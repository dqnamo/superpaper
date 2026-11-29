import { DurableObject } from "cloudflare:workers";
import {
  createDataset,
  evaluateQuery,
  queryFootprint,
} from "@/lib/data/engine";
import {
  MAX_RESPONSE_BYTES,
  normalizeDataQuery,
  type QueryObject,
} from "@/lib/data/query";
import {
  applyOperations,
  prepareDataTransaction,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import { schemaFingerprint } from "@/lib/schema/fingerprint";
import { parseSchemaSpec, type SchemaSpec } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { workspaceDigest } from "./digest";
import {
  loadLinks,
  loadRecords,
  sqliteRecordStore,
  WORKSPACE_DDL,
} from "./sqlite-store";

/**
 * Errors don't keep their class across Durable Object RPC, so methods return
 * a result and the Worker turns failures back into HttpErrors.
 */
export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string };

async function outcome<T>(run: () => Promise<T> | T): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof HttpError) {
      return { ok: false, status: error.status, message: error.message };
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
 * One person's workspace: their schema, records, links and saved views in
 * this object's own SQLite database. The object is addressed by user id, so
 * there is no `user_id` column and no way to reach another person's rows.
 *
 * A Durable Object handles one event at a time and none of the work below
 * waits on anything outside it, so writes are serialized without the
 * Postgres advisory lock.
 */
export class Workspace extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(WORKSPACE_DDL);
  }

  /** The live schema, creating the starter workspace on first use. */
  private liveSchema(): SchemaSpec {
    const row = this.sql
      .exec<{ spec: string }>("select spec from workspace_schema where id = 1")
      .toArray()[0];
    if (row) return JSON.parse(row.spec) as SchemaSpec;
    const spec = parseSchemaSpec(STARTER_SCHEMA);
    this.writeSchema(spec);
    return spec;
  }

  private writeSchema(spec: SchemaSpec) {
    this.sql.exec(
      `insert into workspace_schema (id, spec, fingerprint, updated_at)
       values (1, ?, ?, ?)
       on conflict (id) do update set
         spec = excluded.spec,
         fingerprint = excluded.fingerprint,
         updated_at = excluded.updated_at`,
      JSON.stringify(spec),
      schemaFingerprint(spec),
      Date.now(),
    );
  }

  async getSchema(): Promise<Outcome<SchemaSpec>> {
    return outcome(() => this.liveSchema());
  }

  /** `queryData` from lib/server/data-service.ts, against this database. */
  async query(input: unknown): Promise<Outcome<{ data: unknown }>> {
    return outcome(() => {
      const schema = this.liveSchema();
      let query: QueryObject;
      try {
        query = normalizeDataQuery(schema, input);
      } catch (error) {
        badRequest(error, "Invalid query.");
      }
      const { entities, links } = queryFootprint(schema, query);
      const dataset = createDataset(
        loadRecords(this.sql, entities),
        loadLinks(this.sql, links),
      );
      const data = evaluateQuery(schema, dataset, query);
      if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
        throw new HttpError(
          413,
          "Query result is too large. Use fields, filters, or a smaller limit.",
        );
      }
      return { data };
    });
  }

  /**
   * `transactData` from lib/server/data-service.ts. The shared
   * `applyOperations` runs inside a storage transaction, so a failed check
   * part-way through rolls back every write before it.
   */
  async transact(input: unknown) {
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
      await this.ctx.storage.transaction(() =>
        applyOperations(
          schema,
          sqliteRecordStore(this.sql),
          prepared.operations,
        ),
      );
      return { committed: true, refs: prepared.refs, results };
    });
  }

  /** Replaces the whole workspace with a snapshot, atomically. */
  async importSnapshot(snapshot: WorkspaceSnapshot) {
    return outcome(() => {
      let schema: SchemaSpec;
      try {
        schema = parseSchemaSpec(snapshot.schema);
      } catch (error) {
        badRequest(error, "Invalid schema.");
      }
      this.replaceWith(schema, snapshot);
      return this.summary();
    });
  }

  private replaceWith(schema: SchemaSpec, snapshot: WorkspaceSnapshot) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "delete from record_links; delete from records; delete from views; delete from workspace_schema;",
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
    });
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
}
