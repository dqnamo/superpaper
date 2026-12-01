import { createDataset, type Dataset, evaluateQuery } from "@/lib/data/engine";
import { newId } from "@/lib/data/ids";
import { normalizeDataQuery, type QueryObject } from "@/lib/data/query";
import {
  chunksToOperations,
  type TxBuilders,
  type TxChunk,
  transactionBuilder,
} from "@/lib/data/tx";
import type { SchemaSpec } from "@/lib/schema/spec";
import {
  SyncClient,
  type SyncSnapshot,
  type SyncStatus,
} from "@/lib/sync/client";
import type { WorkspaceState } from "@/lib/sync/memory";
import { dropSyncDatabases, idbStorage } from "@/lib/sync/storage";
import { Auth, type AuthState, type Scope } from "./auth";

/**
 * A Superpaper workspace in the browser: the person's schema, records and
 * links, kept in IndexedDB and in step with Superpaper over a WebSocket.
 * Queries run against that local copy, so they answer at once and work
 * offline. Writes show up immediately, then Superpaper confirms them or
 * rolls them back.
 */

export const DEFAULT_ORIGIN = "https://superpaper.app";
const DEFAULT_SYNC_URL = "wss://api.superpaper.app/sync";

export type SuperpaperConfig = {
  /**
   * Your app's OAuth client id. Leave it out and the SDK registers the app
   * with Superpaper on first sign-in (under `appName`). If you set it, set
   * `redirectUri` to one of the client's registered redirect URIs too.
   */
  clientId?: string;
  /** Shown on Superpaper's consent screen. Defaults to the page's host. */
  appName?: string;
  /** Where Superpaper sends people back after sign-in. Defaults to the current page. */
  redirectUri?: string;
  /**
   * What the app asks for. Defaults to `schema:read data:read data:write`;
   * leave out `data:write` for a read-only app.
   */
  scopes?: Scope[];
  /** Superpaper's web origin. Defaults to https://superpaper.app. */
  origin?: string;
  /** The sync socket. Required when `origin` isn't the default. */
  syncUrl?: string;
  /**
   * Superpaper rejected a change this browser had already shown (and has
   * now rolled back). Defaults to logging it.
   */
  onRejected?: (message: string) => void;
};

export type QueryResult<T = QueryData> = {
  data: T | undefined;
  isLoading: boolean;
  error: Error | undefined;
};

/** Rows by entity, each with `id`, its fields and any nested relations. */
export type QueryData = Record<string, Record<string, any>[]>;

export type Query = Record<string, unknown>;

export type Snapshot = {
  auth: AuthState;
  status: SyncStatus;
  /** A first copy of the workspace (saved or synced) is available. */
  ready: boolean;
  schema: SchemaSpec | undefined;
};

/** Everything the SDK uses: it reads the schema, and reads and writes data. */
const DEFAULT_SCOPES: Scope[] = ["schema:read", "data:read", "data:write"];

const byId = (left: { id: string }, right: { id: string }) =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

const datasets = new WeakMap<WorkspaceState, Dataset>();

function datasetOf(state: WorkspaceState): Dataset {
  let dataset = datasets.get(state);
  if (!dataset) {
    dataset = createDataset(
      [...state.records.values()].sort(byId).map((record) => ({
        id: record.id,
        entity: record.entity,
        data: record.data,
        createdAt: record.createdAt,
      })),
      [...state.links.values()].sort(byId),
    );
    datasets.set(state, dataset);
  }
  return dataset;
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

export class Superpaper {
  readonly auth: Auth;
  /** `db.tx.notes[id].update({...})`: write builders for `transact`. */
  readonly tx: TxBuilders = transactionBuilder();
  private sync: SyncClient | null = null;
  private syncUser: string | null = null;
  private stopSync?: () => void;
  private readonly listeners = new Set<() => void>();
  private snapshot: Snapshot;
  /** The sync client's state as of `snapshot`. */
  private lastState?: WorkspaceState;
  private readonly syncUrl: string;

  constructor(private readonly config: SuperpaperConfig = {}) {
    const origin = (config.origin ?? DEFAULT_ORIGIN).replace(/\/+$/, "");
    if (!config.syncUrl && origin !== DEFAULT_ORIGIN) {
      throw new Error("Set syncUrl when origin isn't https://superpaper.app.");
    }
    if (config.clientId && !config.redirectUri) {
      throw new Error("Set redirectUri along with clientId.");
    }
    this.syncUrl = config.syncUrl ?? DEFAULT_SYNC_URL;
    this.auth = new Auth({
      origin,
      clientId: config.clientId,
      appName: config.appName,
      redirectUri: config.redirectUri,
      scopes: config.scopes ?? DEFAULT_SCOPES,
    });
    this.snapshot = {
      auth: this.auth.getState(),
      status: "offline",
      ready: false,
      schema: undefined,
    };
    this.auth.subscribe(() => this.onAuthChange());
    this.onAuthChange();
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): Snapshot => this.snapshot;

  private publish() {
    const auth = this.auth.getState();
    const sync = this.sync?.getSnapshot();
    const next: Snapshot = {
      auth,
      status: sync?.status ?? "offline",
      ready: sync?.ready ?? false,
      schema: sync?.state.schema?.spec,
    };
    const previous = this.snapshot;
    if (
      previous.auth === next.auth &&
      previous.status === next.status &&
      previous.ready === next.ready &&
      previous.schema === next.schema &&
      this.lastState === sync?.state
    ) {
      return;
    }
    this.lastState = sync?.state;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private onAuthChange() {
    const auth = this.auth.getState();
    const userId = auth.status === "signed-in" ? auth.user.id : null;
    if (userId !== this.syncUser) {
      this.stopSync?.();
      this.sync?.close();
      this.sync = null;
      this.stopSync = undefined;
      this.syncUser = userId;
      if (userId) this.startSync(userId);
      else if (auth.status === "signed-out") void dropSyncDatabases();
    }
    this.publish();
  }

  private startSync(userId: string) {
    const clientId = crypto.randomUUID();
    const sync = new SyncClient({
      url: this.syncUrl,
      clientId,
      storage: idbStorage(`app:${userId}`, clientId),
      token: ({ refresh }) => this.auth.getToken({ refresh }),
      onRejected:
        this.config.onRejected ??
        ((message) => console.warn(`[superpaper] Change undone: ${message}`)),
      onUnauthorized: () => this.auth.clear(),
      checkSession: async () => {
        try {
          return (await this.auth.getToken({ refresh: true })) !== null;
        } catch {
          return true; // Offline, most likely.
        }
      },
    });
    this.sync = sync;
    this.stopSync = sync.subscribe(() => this.publish());
  }

  /** The sync client's current copy, once signed in. */
  private current(): SyncSnapshot | undefined {
    return this.sync?.getSnapshot();
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** Runs a SuperQL query against the local copy, right now. */
  query<T = QueryData>(query: Query): QueryResult<T> {
    const snapshot = this.current();
    if (!snapshot) {
      const isLoading = this.auth.getState().status === "loading";
      return { data: undefined, isLoading, error: undefined };
    }
    const schema = snapshot.state.schema?.spec;
    if (!schema) {
      return { data: undefined, isLoading: true, error: undefined };
    }
    try {
      const data = evaluateQuery(
        schema,
        datasetOf(snapshot.state),
        normalizeDataQuery(schema, query) as QueryObject,
      ) as T;
      return { data, isLoading: false, error: undefined };
    } catch (error) {
      return { data: undefined, isLoading: false, error: asError(error) };
    }
  }

  /**
   * Calls `listener` with the query's result now and whenever it changes,
   * until the returned function is called.
   */
  subscribeQuery<T = QueryData>(
    query: Query,
    listener: (result: QueryResult<T>) => void,
  ): () => void {
    const watch = this.watchQuery<T>(query);
    listener(watch.getSnapshot());
    return watch.subscribe(() => listener(watch.getSnapshot()));
  }

  /**
   * A store for one query, shaped for React's useSyncExternalStore: its
   * snapshot keeps the same identity until the result actually changes.
   */
  watchQuery<T = QueryData>(query: Query | null) {
    let seen: Snapshot | undefined;
    let serialized = "";
    let result: QueryResult<T> = {
      data: undefined,
      isLoading: true,
      error: undefined,
    };
    const getSnapshot = (): QueryResult<T> => {
      if (seen === this.snapshot) return result;
      seen = this.snapshot;
      const next: QueryResult<T> = query
        ? this.query<T>(query)
        : { data: undefined, isLoading: false, error: undefined };
      const key = JSON.stringify([
        next.isLoading,
        next.error?.message,
        next.data,
      ]);
      if (key !== serialized) {
        serialized = key;
        result = next;
      }
      return result;
    };
    return { subscribe: this.subscribe, getSnapshot };
  }

  /** Resolves with the query's result once the workspace has loaded. */
  async queryOnce<T = QueryData>(query: Query): Promise<T> {
    const sync = this.sync;
    if (!sync) throw new Error("Sign in to Superpaper first.");
    await sync.whenReady();
    const result = this.query<T>(query);
    if (result.error) throw result.error;
    return result.data as T;
  }

  // -------------------------------------------------------------------------
  // Writing
  // -------------------------------------------------------------------------

  /** A new record id, for `db.tx[entity][db.id()]`. */
  id(): string {
    return newId();
  }

  /**
   * Applies changes. They show in every query at once (and are kept if the
   * page closes before they're sent); the promise settles when Superpaper
   * has confirmed them, and rejects if it refused them (they're rolled
   * back) or if they're invalid. Offline, it waits for the connection.
   */
  async transact(chunks: TxChunk | TxChunk[]): Promise<void> {
    const sync = this.sync;
    if (!sync) throw new Error("Sign in to Superpaper first.");
    const operations = chunksToOperations(
      Array.isArray(chunks) ? chunks : [chunks],
    );
    if (operations.length === 0) return;
    const result = sync.mutate("data.transact", { operations });
    const local = await result.client;
    if (local.type === "error") throw new Error(local.error.message);
    const server = await result.server;
    if (server.type === "error") throw new Error(server.error.message);
  }

  // -------------------------------------------------------------------------
  // Session
  // -------------------------------------------------------------------------

  signIn(): Promise<void> {
    return this.auth.signIn();
  }

  /** Signs out and deletes this browser's copy of the workspace. */
  async signOut(): Promise<void> {
    await this.auth.signOut();
  }

  /** Closes the connection. The instance can't be used afterwards. */
  close() {
    this.stopSync?.();
    this.sync?.close();
    this.sync = null;
  }
}
