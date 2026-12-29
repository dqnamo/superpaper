import { DurableObject } from "cloudflare:workers";
import type { TransactionOperation } from "@/lib/data/spec";
import {
  applyOperations,
  prepareDataTransaction,
  prepareOperations,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import {
  type Actor,
  type ChangeContext,
  type ChangeKind,
  type UndoResult,
  undoInputSchema,
} from "@/lib/history/spec";
import { schemaFingerprint } from "@/lib/schema/fingerprint";
import { parseSchemaSpec, type SchemaSpec } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { isMutationName, runMutation } from "@/lib/sync/mutators";
import {
  type Changes,
  type ClientMessage,
  type Mutation,
  type ServerMessage,
  SYNC_PROTOCOL,
} from "@/lib/sync/protocol";
import { WORKSPACE_DDL } from "./ddl";
import { workspaceDigest } from "./digest";
import {
  changeThatDeleted,
  clearHistory,
  pruneHistory,
  readHistory,
  recordChange,
  undoChanges,
} from "./history";
import { applySchemaPlan, createSchemaPlan } from "./schema-plans";
import {
  createView,
  deleteView,
  getView,
  type ListRecordsOptions,
  listRecords,
  listViews,
  queryData,
  restOperations,
  runView,
  updateView,
} from "./services";
import {
  changesSince,
  isEmptyChanges,
  readSchemaRow,
  readViews,
  sqliteMutationTx,
  sqliteRecordStore,
} from "./store";

/**
 * Errors don't keep their class across Durable Object RPC, so methods return
 * an outcome and the Worker turns failures back into HttpErrors.
 */
export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string; details?: unknown };

async function outcome<T>(run: () => Promise<T> | T): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof HttpError) {
      return {
        ok: false,
        status: error.status,
        message: error.message,
        details: error.details,
      };
    }
    throw error;
  }
}

function badRequest(error: unknown, fallback: string): never {
  if (error instanceof HttpError) throw error;
  throw new HttpError(400, error instanceof Error ? error.message : fallback);
}

/** A copy of one person's workspace, as exported from Postgres. */
export type WorkspaceSnapshot = {
  schema: SchemaSpec;
  records: {
    id: string;
    entity: string;
    data: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
  }[];
  links: {
    id: string;
    link: string;
    sourceId: string;
    targetId: string;
    createdAt: number;
  }[];
  views: {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    query: unknown;
    parameters: unknown;
    createdAt: number;
    updatedAt: number;
  }[];
};

/**
 * What a socket may do, as the Worker determined from its token (see
 * `syncAccess` in ../index.ts). Superpaper's own app gets `{}`.
 */
export type SyncSocketAccess = {
  /** The token lacks `data:write`: every mutation is rejected. */
  readOnly?: true;
  /** When the token stops working (ms since the epoch). */
  expiresAt?: number;
  /** Who the socket's changes are by, in history. The person by default. */
  actor?: Actor;
};

/** The header the Worker passes SyncSocketAccess in, as JSON. */
export const SYNC_ACCESS_HEADER = "x-superpaper-sync-access";

/** Closing a socket whose token has expired; the client gets a new one. */
const TOKEN_EXPIRED = 4401;

/** What a sync socket remembers across hibernation. */
type SocketState = SyncSocketAccess & {
  /** The version this socket has been sent; -1 before its hello. */
  version: number;
  clientIds: string[];
};

function parseAccess(value: string | null): SyncSocketAccess {
  const parsed = JSON.parse(value ?? "{}") as SyncSocketAccess;
  return {
    ...(parsed.readOnly ? { readOnly: true } : {}),
    ...(Number.isFinite(parsed.expiresAt)
      ? { expiresAt: parsed.expiresAt }
      : {}),
    ...(parsed.actor?.type === "app" ? { actor: parsed.actor } : {}),
  };
}

/** Writes made outside any request (imports, maintenance). */
const SYSTEM: ChangeContext = { actor: { type: "system" }, via: "admin" };

type WriteOptions = {
  broadcast?: boolean;
  /** Who is writing, for history. */
  context?: ChangeContext;
  kind?: ChangeKind;
  undoes?: number[];
  /** Run the write, then roll it back. */
  dryRun?: boolean;
};

/** Thrown to roll back a dry run, carrying its result out. */
class DryRun<T> {
  constructor(readonly value: T) {}
}

const PRUNE_EVERY_MS = 3_600_000;

function isExpired(state: SocketState | null) {
  return state?.expiresAt !== undefined && state.expiresAt <= Date.now();
}

/** Rows per sync message when a snapshot is split up. */
const ROWS_PER_MESSAGE = 2000;
const MAX_CLIENT_IDS = 32;
const MAX_MUTATIONS_PER_PUSH = 100;

/**
 * One person's workspace: their schema, records, links, saved views and
 * schema plans, in this object's own SQLite database. The object is
 * addressed by user id, so there is no `user_id` column and no way to reach
 * another person's rows.
 *
 * Every write goes through `write`, which bumps the workspace version inside
 * the transaction and then pushes what changed to every connected browser.
 * The object handles one event at a time and the writes never wait on
 * anything outside it, so they are serialized without a lock.
 */
export class Workspace extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private deleted = false;
  private prunedAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(WORKSPACE_DDL);
    if (!readSchemaRow(this.sql)) {
      // A new workspace starts from the starter schema.
      this.sql.exec("update sync_meta set version = version + 1");
      this.writeSchema(parseSchemaSpec(STARTER_SCHEMA));
    }
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(
        JSON.stringify({ t: "ping" }),
        JSON.stringify({ t: "pong" }),
      ),
    );
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private assertLive() {
    if (this.deleted) throw new HttpError(404, "Account not found.");
  }

  private liveSchema(): SchemaSpec {
    this.assertLive();
    const row = readSchemaRow(this.sql);
    if (!row) throw new HttpError(409, "Your workspace is not ready yet.");
    return row.spec;
  }

  private writeSchema(spec: SchemaSpec, now = Date.now()) {
    this.sql.exec(
      `insert into workspace_schema (id, spec, fingerprint, updated_at)
       values (1, ?, ?, ?)
       on conflict (id) do update set
         spec = excluded.spec,
         fingerprint = excluded.fingerprint,
         updated_at = excluded.updated_at`,
      JSON.stringify(spec),
      schemaFingerprint(spec),
      now,
    );
  }

  private version() {
    return this.sql
      .exec<{ version: number; reset_version: number }>(
        "select version, reset_version from sync_meta",
      )
      .one();
  }

  /**
   * Runs `work` in one transaction stamped with a new workspace version,
   * and files what it changed in history as one change. If it throws,
   * nothing it did (nor the version bump) is kept.
   */
  private async write<T>(
    work: () => T | Promise<T>,
    options: WriteOptions = {},
  ): Promise<T> {
    return (await this.writeChange(work, options)).value;
  }

  /** `write`, also returning the change it made (null if none). */
  private async writeChange<T>(
    work: (version: number) => T | Promise<T>,
    options: WriteOptions = {},
  ): Promise<{ value: T; change: number | null }> {
    this.assertLive();
    let result: { value: T; change: number | null };
    try {
      result = await this.ctx.storage.transaction(async () => {
        this.sql.exec("update sync_meta set version = version + 1");
        const value = await work(this.version().version);
        const change = recordChange(
          this.sql,
          options.context ?? SYSTEM,
          options.kind ?? "data",
          { undoes: options.undoes },
        );
        if (options.dryRun) throw new DryRun({ value, change: null });
        return { value, change };
      });
    } catch (error) {
      if (error instanceof DryRun) return error.value as typeof result;
      throw error;
    }
    if (Date.now() - this.prunedAt > PRUNE_EVERY_MS) {
      this.prunedAt = Date.now();
      pruneHistory(this.sql);
    }
    if (options.broadcast !== false) this.broadcast();
    return result;
  }

  private applyRecordOperations(
    operations: TransactionOperation[],
    context: ChangeContext,
  ) {
    return this.write(
      () => {
        const schema = this.liveSchema();
        let prepared: ReturnType<typeof prepareOperations>;
        try {
          prepared = prepareOperations(schema, operations);
        } catch (error) {
          badRequest(error, "Invalid operation.");
        }
        return applyOperations(
          schema,
          sqliteRecordStore(this.sql),
          prepared.operations,
        );
      },
      { context },
    );
  }

  // -------------------------------------------------------------------------
  // Schema
  // -------------------------------------------------------------------------

  async getSchema(): Promise<Outcome<SchemaSpec>> {
    return outcome(() => this.liveSchema());
  }

  async planSchema(schema: unknown, renames: unknown) {
    return outcome(() =>
      createSchemaPlan(this.sql, this.liveSchema(), schema, renames),
    );
  }

  async applySchema(
    planId: unknown,
    context: ChangeContext = SYSTEM,
  ): Promise<Outcome<SchemaSpec>> {
    return outcome(() => {
      if (typeof planId !== "string") {
        throw new HttpError(400, "planId is required.");
      }
      return this.write(
        () => {
          const proposed = applySchemaPlan(this.sql, this.liveSchema(), planId);
          this.writeSchema(proposed);
          return proposed;
        },
        { context, kind: "schema" },
      );
    });
  }

  // -------------------------------------------------------------------------
  // Data (MCP query / transact)
  // -------------------------------------------------------------------------

  async query(input: unknown) {
    return outcome(() => queryData(this.sql, this.liveSchema(), input));
  }

  /** MCP `transact`: validated operations, with refs, dry runs and confirm. */
  async transact(input: unknown, context: ChangeContext = SYSTEM) {
    return outcome(async () => {
      const schema = this.liveSchema();
      let prepared: ReturnType<typeof prepareDataTransaction>;
      try {
        prepared = prepareDataTransaction(schema, input);
      } catch (error) {
        badRequest(error, "Invalid transaction.");
      }
      const results = prepared.operations.map(({ operation, id }, index) => ({
        index,
        action: operation.action,
        entity: operation.entity,
        id,
      }));
      if (prepared.dryRun) {
        return { committed: false, dryRun: true, refs: prepared.refs, results };
      }
      const { change } = await this.writeChange(
        () =>
          applyOperations(
            this.liveSchema(),
            sqliteRecordStore(this.sql),
            prepared.operations,
          ),
        { context },
      );
      return { committed: true, change, refs: prepared.refs, results };
    });
  }

  // -------------------------------------------------------------------------
  // REST records
  // -------------------------------------------------------------------------

  async listRecords(entity: string, options: ListRecordsOptions) {
    return outcome(() =>
      listRecords(this.sql, this.liveSchema(), entity, options),
    );
  }

  async createRecord(
    entity: string,
    data: unknown,
    context: ChangeContext = SYSTEM,
  ) {
    return outcome(async () => {
      const { id, operation } = restOperations.create(
        this.liveSchema(),
        entity,
        data,
      );
      await this.applyRecordOperations([operation], context);
      return { id };
    });
  }

  async updateRecord(
    entity: string,
    id: string,
    data: unknown,
    context: ChangeContext = SYSTEM,
  ) {
    return outcome(async () => {
      const { operation } = restOperations.update(
        this.liveSchema(),
        entity,
        id,
        data,
      );
      await this.applyRecordOperations([operation], context);
      return { id };
    });
  }

  async deleteRecord(
    entity: string,
    id: string,
    context: ChangeContext = SYSTEM,
  ) {
    return outcome(async () => {
      const { operation } = restOperations.delete(
        this.liveSchema(),
        entity,
        id,
      );
      await this.applyRecordOperations([operation], context);
      return { id, deleted: true as const };
    });
  }

  async linkRecords(
    entity: string,
    id: string,
    label: string,
    targetIds: string | string[],
    unlink: boolean,
    context: ChangeContext = SYSTEM,
  ) {
    return outcome(async () => {
      const { operation } = restOperations.link(
        this.liveSchema(),
        entity,
        id,
        label,
        targetIds,
        unlink,
      );
      await this.applyRecordOperations([operation], context);
      return { id };
    });
  }

  // -------------------------------------------------------------------------
  // Saved views (MCP)
  // -------------------------------------------------------------------------

  async listViews() {
    return outcome(() => {
      this.assertLive();
      return listViews(this.sql);
    });
  }

  async getView(slug: string) {
    return outcome(() => {
      this.assertLive();
      return getView(this.sql, slug);
    });
  }

  async runView(
    slug: string,
    options: { params?: Record<string, unknown>; timezone?: string },
  ) {
    return outcome(() => runView(this.sql, this.liveSchema(), slug, options));
  }

  async createView(input: unknown, context: ChangeContext = SYSTEM) {
    return outcome(() =>
      this.write(() => createView(this.sql, this.liveSchema(), input), {
        context,
      }),
    );
  }

  async updateView(
    slug: string,
    patch: unknown,
    context: ChangeContext = SYSTEM,
  ) {
    return outcome(() =>
      this.write(() => updateView(this.sql, this.liveSchema(), slug, patch), {
        context,
      }),
    );
  }

  async deleteView(slug: string, context: ChangeContext = SYSTEM) {
    return outcome(() =>
      this.write(() => deleteView(this.sql, slug), { context }),
    );
  }

  // -------------------------------------------------------------------------
  // History and undo
  // -------------------------------------------------------------------------

  /** A page of change history, newest first (see lib/history/spec.ts). */
  async history(query: unknown) {
    return outcome(() => {
      this.assertLive();
      return readHistory(this.sql, query);
    });
  }

  /** Undoes changes, as a new change. MCP `undo` and the app's History. */
  async undo(
    input: unknown,
    context: ChangeContext = SYSTEM,
  ): Promise<Outcome<UndoResult>> {
    return outcome(() => {
      const parsed = undoInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new HttpError(
          400,
          parsed.error.issues[0]?.message ?? "Invalid undo.",
        );
      }
      const { changes, dryRun, force, confirm } = parsed.data;
      if (!dryRun && !confirm) {
        throw new HttpError(400, "Undo requires confirm: true.");
      }
      return this.runUndo(changes, { dryRun, force }, context);
    });
  }

  /** Undoes the latest deletion of a record (the app's "Undo" toast). */
  async undoDeletion(
    recordId: string,
    context: ChangeContext = SYSTEM,
  ): Promise<Outcome<UndoResult>> {
    return outcome(() => {
      this.assertLive();
      return this.runUndo([changeThatDeleted(this.sql, recordId)], {}, context);
    });
  }

  private async runUndo(
    changes: number[],
    options: { dryRun?: boolean; force?: boolean },
    context: ChangeContext,
  ): Promise<UndoResult> {
    const { value, change } = await this.writeChange(
      (version) =>
        undoChanges(this.sql, this.liveSchema(), changes, {
          force: options.force,
          undoVersion: version,
        }),
      {
        context,
        kind: "undo",
        undoes: [...new Set(changes)].sort((a, b) => b - a),
        dryRun: options.dryRun,
      },
    );
    return {
      committed: !options.dryRun,
      ...(options.dryRun ? { dryRun: true as const } : {}),
      change,
      ...value,
    };
  }

  // -------------------------------------------------------------------------
  // Import and deletion
  // -------------------------------------------------------------------------

  /**
   * Replaces the whole workspace with a snapshot, atomically. Refuses (409)
   * if the workspace has been written to since it was created or last
   * imported, so re-running the migration after the switch-over can't
   * overwrite new work, unless `force` is set.
   */
  async importSnapshot(snapshot: WorkspaceSnapshot, force = false) {
    return outcome(async () => {
      let schema: SchemaSpec;
      try {
        schema = parseSchemaSpec(snapshot.schema);
      } catch (error) {
        badRequest(error, "Invalid schema.");
      }
      const meta = this.sql
        .exec<{ version: number; imported_version: number | null }>(
          "select version, imported_version from sync_meta",
        )
        .one();
      const untouched =
        meta.imported_version === null
          ? meta.version <= 1
          : meta.version === meta.imported_version;
      if (!untouched && !force) {
        throw new HttpError(
          409,
          "This workspace has changed since it was created or imported. Pass force to replace it anyway.",
        );
      }
      await this.write(() => {
        this.replaceWith(schema, snapshot);
        // Earlier history describes rows that are gone.
        clearHistory(this.sql);
        this.sql.exec("update sync_meta set imported_version = version");
      });
      return this.summary();
    });
  }

  private replaceWith(schema: SchemaSpec, snapshot: WorkspaceSnapshot) {
    this.sql.exec(
      "delete from record_links; delete from records; delete from views; delete from schema_plans;",
    );
    this.writeSchema(schema);
    for (const record of snapshot.records) {
      this.sql.exec(
        "insert into records (id, entity, data, created_at, updated_at) values (?, ?, ?, ?, ?)",
        record.id,
        record.entity,
        JSON.stringify(record.data ?? {}),
        record.createdAt,
        record.updatedAt,
      );
    }
    for (const link of snapshot.links) {
      this.sql.exec(
        "insert into record_links (id, link, source_id, target_id, created_at) values (?, ?, ?, ?, ?)",
        link.id,
        link.link,
        link.sourceId,
        link.targetId,
        link.createdAt,
      );
    }
    for (const view of snapshot.views) {
      this.sql.exec(
        "insert into views (id, slug, name, description, query, parameters, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
        view.id,
        view.slug,
        view.name,
        view.description,
        JSON.stringify(view.query),
        view.parameters == null ? null : JSON.stringify(view.parameters),
        view.createdAt,
        view.updatedAt,
      );
    }
    // Every browser starts over from a full snapshot.
    this.sql.exec(
      "delete from tombstones; update sync_meta set reset_version = version;",
    );
  }

  /** Row counts, size, schema fingerprint and content digest. */
  private async summary() {
    const count = (table: string) =>
      this.sql.exec<{ n: number }>(`select count(*) as n from ${table}`).one()
        .n;
    const fingerprint = this.sql
      .exec<{ fingerprint: string }>(
        "select fingerprint from workspace_schema where id = 1",
      )
      .one().fingerprint;
    const records = this.sql
      .exec<{ id: string; entity: string; data: string }>(
        "select id, entity, data from records",
      )
      .toArray()
      .map((row) => ({ ...row, data: JSON.parse(row.data) }));
    const links = this.sql
      .exec<{ id: string; link: string; sourceId: string; targetId: string }>(
        `select id, link, source_id as sourceId, target_id as targetId
         from record_links`,
      )
      .toArray();
    return {
      records: count("records"),
      links: count("record_links"),
      views: count("views"),
      bytes: this.sql.databaseSize,
      fingerprint,
      digest: await workspaceDigest(records, links),
    };
  }

  /** Counts, size, schema fingerprint, content digest and version. */
  async describe() {
    return outcome(async () => {
      this.assertLive();
      return { ...(await this.summary()), version: this.version().version };
    });
  }

  /** The whole workspace, in the shape importSnapshot takes (backups). */
  async exportSnapshot(): Promise<WorkspaceSnapshot & { version: number }> {
    this.assertLive();
    const records = this.sql
      .exec<{
        id: string;
        entity: string;
        data: string;
        created_at: number;
        updated_at: number;
      }>("select id, entity, data, created_at, updated_at from records")
      .toArray()
      .map((row) => ({
        id: row.id,
        entity: row.entity,
        data: JSON.parse(row.data),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    const links = this.sql
      .exec<{
        id: string;
        link: string;
        source_id: string;
        target_id: string;
        created_at: number;
      }>("select id, link, source_id, target_id, created_at from record_links")
      .toArray()
      .map((row) => ({
        id: row.id,
        link: row.link,
        sourceId: row.source_id,
        targetId: row.target_id,
        createdAt: row.created_at,
      }));
    return {
      version: this.version().version,
      schema: this.liveSchema(),
      records,
      links,
      views: readViews(this.sql),
    };
  }

  /**
   * Point-in-time recovery: rewinds this workspace's whole database to how
   * it was at `at` (ms since the epoch, within the last 30 days) or at a
   * bookmark (such as the `undo` of an earlier restore). The object
   * restarts to apply it; browsers then get a full snapshot, since their
   * version is ahead of the restored one. Returns the bookmark to undo it.
   */
  async restoreTo(target: { at?: number; bookmark?: string }) {
    return outcome(async () => {
      this.assertLive();
      const { at, bookmark: given } = target;
      if (!given && (!Number.isFinite(at) || (at as number) > Date.now())) {
        throw new HttpError(400, "Give a time in the past, or a bookmark.");
      }
      let undo: string;
      let bookmark: string;
      try {
        undo = await this.ctx.storage.getCurrentBookmark();
        bookmark =
          given ?? (await this.ctx.storage.getBookmarkForTime(at as number));
        await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
      } catch (error) {
        throw new HttpError(
          500,
          `Restore failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.close(1012, "Workspace restored");
        } catch {
          // Already closing.
        }
      }
      // Restart after this call returns, so the restore takes effect.
      this.ctx.waitUntil(
        (async () => {
          await scheduler.wait(50);
          this.ctx.abort("Restoring a point in time");
        })(),
      );
      return {
        restoredTo: at ? new Date(at).toISOString() : undefined,
        bookmark,
        undo,
      };
    });
  }

  /** Disconnecting an app: close the sockets it has open. */
  async closeApp(clientId: string) {
    for (const socket of this.ctx.getWebSockets()) {
      const state = socket.deserializeAttachment() as SocketState | null;
      if (state?.actor?.type !== "app" || state.actor.id !== clientId) continue;
      try {
        socket.close(TOKEN_EXPIRED, "Disconnected");
      } catch {
        // Already closing.
      }
    }
  }

  /** Deleting the account: close every browser and drop the database. */
  async destroy() {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(4404, "Account deleted");
      } catch {
        // Already closing.
      }
    }
    await this.ctx.storage.deleteAll();
    this.deleted = true;
  }

  // -------------------------------------------------------------------------
  // Sync
  // -------------------------------------------------------------------------

  /** The Worker forwards authenticated WebSocket upgrades here. */
  async fetch(request: Request): Promise<Response> {
    if (this.deleted) return new Response("Account not found", { status: 404 });
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const state: SocketState = {
      ...parseAccess(request.headers.get(SYNC_ACCESS_HEADER)),
      version: -1,
      clientIds: [],
    };
    server.serializeAttachment(state);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": SYNC_PROTOCOL },
    });
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    let message: ClientMessage;
    try {
      message = JSON.parse(
        typeof raw === "string" ? raw : new TextDecoder().decode(raw),
      );
    } catch {
      return this.send(socket, { t: "error", message: "Invalid message." });
    }
    if (this.deleted) {
      socket.close(4404, "Account deleted");
      return;
    }
    const state = socket.deserializeAttachment() as SocketState;
    if (isExpired(state)) {
      socket.close(TOKEN_EXPIRED, "Token expired");
      return;
    }
    switch (message.t) {
      case "hello": {
        const clientIds = Array.isArray(message.clientIds)
          ? message.clientIds
              .filter((id) => typeof id === "string" && id.length <= 64)
              .slice(0, MAX_CLIENT_IDS)
          : [];
        const since = Number.isSafeInteger(message.version)
          ? message.version
          : 0;
        this.sendSync(socket, { ...state, version: since, clientIds });
        return;
      }
      case "push": {
        if (state.version < 0) {
          return this.send(socket, { t: "error", message: "Say hello first." });
        }
        const mutations = Array.isArray(message.mutations)
          ? message.mutations.slice(0, MAX_MUTATIONS_PER_PUSH)
          : [];
        for (const mutation of mutations) {
          await this.processMutation(socket, mutation, state);
        }
        this.broadcast();
        return;
      }
      case "ping":
        return this.send(socket, { t: "pong" });
      default:
        return this.send(socket, { t: "error", message: "Unknown message." });
    }
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string) {
    try {
      socket.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  private send(socket: WebSocket, message: ServerMessage) {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // The socket closed; it will resync when it reconnects.
    }
  }

  private lastMutationIds(clientIds: string[]): Record<string, number> {
    const lmids: Record<string, number> = {};
    for (const clientId of clientIds) {
      const row = this.sql
        .exec<{ last_mutation_id: number }>(
          "select last_mutation_id from sync_clients where client_id = ?",
          clientId,
        )
        .toArray()[0];
      lmids[clientId] = row?.last_mutation_id ?? 0;
    }
    return lmids;
  }

  private setLastMutationId(clientId: string, id: number) {
    this.sql.exec(
      `insert into sync_clients (client_id, last_mutation_id, updated_at)
       values (?, ?, ?)
       on conflict (client_id) do update set
         last_mutation_id = excluded.last_mutation_id,
         updated_at = excluded.updated_at`,
      clientId,
      id,
      Date.now(),
    );
  }

  /**
   * Applies one browser mutation, unless it was already processed. A
   * rejected mutation still counts as processed, so the browser drops it
   * (undoing its optimistic effect) and moves on to the next.
   */
  private async processMutation(
    socket: WebSocket,
    mutation: Mutation,
    access: SyncSocketAccess,
  ) {
    const valid =
      mutation &&
      typeof mutation.clientId === "string" &&
      mutation.clientId.length <= 64 &&
      Number.isSafeInteger(mutation.id) &&
      mutation.id > 0;
    if (!valid) {
      return this.send(socket, { t: "error", message: "Invalid mutation." });
    }
    // Checked inside each transaction, so a mutation two sockets both send
    // (an adopted queue) is applied once.
    const processed = () =>
      mutation.id <=
      this.lastMutationIds([mutation.clientId])[mutation.clientId];
    try {
      if (access.readOnly) {
        throw new HttpError(
          403,
          "This app can read your workspace but not change it.",
        );
      }
      if (!isMutationName(mutation.name)) {
        throw new HttpError(400, `Unknown mutation: ${String(mutation.name)}`);
      }
      await this.write(
        async () => {
          if (processed()) return;
          await runMutation(
            sqliteMutationTx(this.sql, this.liveSchema()),
            mutation.name,
            mutation.args,
          );
          this.setLastMutationId(mutation.clientId, mutation.id);
        },
        {
          broadcast: false,
          context: { actor: access.actor ?? { type: "user" }, via: "app" },
        },
      );
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      const skipped = await this.write(
        () => {
          if (processed()) return true;
          this.setLastMutationId(mutation.clientId, mutation.id);
          return false;
        },
        { broadcast: false },
      );
      if (skipped) return;
      this.send(socket, {
        t: "rejected",
        clientId: mutation.clientId,
        mutationId: mutation.id,
        status: error instanceof HttpError ? error.status : 500,
        message:
          error instanceof Error ? error.message : "The change was rejected.",
      });
    }
  }

  /**
   * Sends a socket everything after `state.version` (or a full snapshot),
   * split into parts if it is large, and records what it has been sent.
   */
  private sendSync(
    socket: WebSocket,
    state: SocketState,
    cache?: Map<number, Changes>,
  ) {
    const { version, reset_version } = this.version();
    const reset =
      state.version <= 0 ||
      state.version < reset_version ||
      state.version > version;
    const since = reset ? 0 : state.version;
    let changes = cache?.get(since);
    if (!changes) {
      changes = changesSince(this.sql, since);
      cache?.set(since, changes);
    }
    const lmids = this.lastMutationIds(state.clientIds);
    const parts = splitChanges(changes);
    parts.forEach((part, index) => {
      this.send(socket, {
        t: "sync",
        version,
        ...(reset ? { reset: true as const } : {}),
        ...(index < parts.length - 1 ? { partial: true as const } : {}),
        lmids,
        ...part,
      });
    });
    socket.serializeAttachment({ ...state, version } satisfies SocketState);
  }

  /** Brings every connected browser up to the current version. */
  private broadcast() {
    const { version } = this.version();
    const cache = new Map<number, Changes>();
    for (const socket of this.ctx.getWebSockets()) {
      const state = socket.deserializeAttachment() as SocketState | null;
      if (!state || state.version < 0 || state.version === version) continue;
      if (isExpired(state)) {
        try {
          socket.close(TOKEN_EXPIRED, "Token expired");
        } catch {
          // Already closing.
        }
        continue;
      }
      this.sendSync(socket, state, cache);
    }
  }
}

/** Splits a large change set into messages of at most ROWS_PER_MESSAGE rows. */
function splitChanges(changes: Changes): Changes[] {
  if (isEmptyChanges(changes)) return [{}];
  const parts: Changes[] = [];
  let current: Changes = {};
  let size = 0;
  if (changes.schema) current.schema = changes.schema;
  if (changes.deleted) current.deleted = changes.deleted;
  for (const key of ["records", "links", "views"] as const) {
    const rows = changes[key] ?? [];
    for (let start = 0; start < rows.length; ) {
      const room = ROWS_PER_MESSAGE - size;
      const slice = rows.slice(start, start + room);
      (current[key] as unknown[]) = [
        ...((current[key] as unknown[]) ?? []),
        ...slice,
      ];
      size += slice.length;
      start += slice.length;
      if (size >= ROWS_PER_MESSAGE) {
        parts.push(current);
        current = {};
        size = 0;
      }
    }
  }
  if (size > 0 || parts.length === 0 || current.schema || current.deleted) {
    parts.push(current);
  }
  return parts;
}
