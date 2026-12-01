import {
  applyChanges,
  cloneState,
  emptyState,
  memoryTx,
  type WorkspaceState,
} from "./memory";
import { runMutation } from "./mutators";
import {
  type Changes,
  type ClientMessage,
  type Mutation,
  type MutationName,
  type ServerMessage,
  SYNC_PROTOCOL,
} from "./protocol";

/**
 * The browser's copy of one workspace, kept in sync with its Workspace
 * Durable Object over a WebSocket.
 *
 * What the app sees is the server's confirmed copy (`base`) with this
 * browser's not-yet-confirmed mutations applied on top, using the same
 * mutators the server runs. When the server reports a mutation processed,
 * it is dropped: its effect is in `base` by then, or, if the server
 * rejected it, it simply disappears. Confirmed rows and pending mutations
 * are saved (SyncStorage), so the workspace opens offline and changes made
 * offline are sent when the connection returns.
 */

export type SyncStatus = "connecting" | "online" | "offline";

export type SyncSnapshot = {
  state: WorkspaceState;
  /** The first sync (or a saved copy) has arrived. */
  ready: boolean;
  status: SyncStatus;
};

export type MutationOutcome =
  | { type: "ok" }
  | { type: "error"; error: { message: string } };

export type MutationResult = {
  /** Settles once the change is applied locally. */
  client: Promise<MutationOutcome>;
  /** Settles once the server has applied or rejected it. */
  server: Promise<MutationOutcome>;
};

/** Where the client keeps its copy between visits. */
export interface SyncStorage {
  load(): Promise<{
    base: WorkspaceState;
    queues: Record<string, Mutation[]>;
  }>;
  /** Records a synced change. `reset` replaces everything. */
  saveChanges(changes: Changes, version: number, reset: boolean): Promise<void>;
  saveQueue(clientId: string, mutations: Mutation[]): Promise<void>;
  /** Claims queues left by closed tabs; returns the client ids now owned. */
  adoptOrphans(clientIds: string[]): Promise<string[]>;
  close(): void;
}

/**
 * Supplies the token for each connection. `refresh` is set when the server
 * closed the socket because the last token expired. Returning null means
 * the person is signed out.
 */
export type SyncTokenProvider = (options: {
  refresh: boolean;
}) => Promise<string | null>;

export type SyncClientOptions = {
  url: string;
  /** A session token, or a provider for short-lived (OAuth) tokens. */
  token: string | SyncTokenProvider;
  storage: SyncStorage;
  /** A mutation the browser applied was rejected by the server. */
  onRejected?: (message: string) => void;
  /** The account is gone, or the session no longer works. */
  onUnauthorized?: () => void;
  /** Asked after failed connections, to tell "offline" from "signed out". */
  checkSession?: () => Promise<boolean>;
  WebSocket?: typeof WebSocket;
  clientId?: string;
};

type Pending = {
  mutation: Mutation;
  settle: (outcome: MutationOutcome) => void;
  rejection?: string;
};

/** Close codes from the server (workers/api/src/workspace/workspace.ts). */
const ACCOUNT_DELETED = 4404;
const TOKEN_EXPIRED = 4401;

const PUSH_BATCH = 100;
const PING_MS = 25_000;
const PONG_TIMEOUT_MS = 10_000;
const MAX_BACKOFF_MS = 30_000;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class SyncClient {
  readonly clientId: string;
  private base: WorkspaceState = emptyState();
  private snapshot: SyncSnapshot = {
    state: emptyState(),
    ready: false,
    status: "connecting",
  };
  private readonly listeners = new Set<() => void>();
  /** Pending mutations by client id: this tab's and any adopted ones. */
  private readonly queues = new Map<string, Pending[]>();
  private nextId = 1;
  private socket?: WebSocket;
  private closed = false;
  private failures = 0;
  /** The last socket closed because its token expired. */
  private refreshToken = false;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private pingTimer?: ReturnType<typeof setInterval>;
  private pongTimer?: ReturnType<typeof setTimeout>;
  private partial: Extract<ServerMessage, { t: "sync" }>[] = [];
  /** Serializes everything that reads or replaces `base` and the view. */
  private work: Promise<void> = Promise.resolve();
  private readonly started: Promise<void>;

  constructor(private readonly options: SyncClientOptions) {
    this.clientId = options.clientId ?? crypto.randomUUID();
    this.queues.set(this.clientId, []);
    this.started = this.serial(async () => {
      const saved = await options.storage.load();
      this.base = saved.base;
      const orphans = Object.keys(saved.queues).filter(
        (id) => id !== this.clientId && saved.queues[id].length > 0,
      );
      for (const id of await options.storage.adoptOrphans(orphans)) {
        this.queues.set(
          id,
          saved.queues[id].map((mutation) => ({ mutation, settle: () => {} })),
        );
      }
      await this.rebuild(Boolean(this.base.schema));
    });
    void this.started.then(() => this.connect());
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SyncSnapshot => this.snapshot;

  /** Resolves once a first copy (saved or synced) is available. */
  whenReady(): Promise<void> {
    if (this.snapshot.ready) return Promise.resolve();
    return new Promise((resolve) => {
      const stop = this.subscribe(() => {
        if (this.snapshot.ready) {
          stop();
          resolve();
        }
      });
    });
  }

  mutate(name: MutationName, args: unknown): MutationResult {
    let settleServer!: (outcome: MutationOutcome) => void;
    const server = new Promise<MutationOutcome>((resolve) => {
      settleServer = resolve;
    });
    // On a first visit the page can render (from /api/session) a moment
    // before the first sync; changes made then wait for it.
    const client = this.whenReady().then(() =>
      this.serial(async (): Promise<MutationOutcome> => {
        const mutation: Mutation = {
          clientId: this.clientId,
          id: this.nextId++,
          name,
          args,
        };
        // Apply to the current view first: a change the browser itself
        // rejects is never queued or sent.
        const next = cloneState(this.snapshot.state);
        try {
          await runMutation(memoryTx(next, Date.now()), name, args);
        } catch (error) {
          this.nextId -= 1;
          const outcome = {
            type: "error" as const,
            error: { message: errorMessage(error) },
          };
          settleServer(outcome);
          return outcome;
        }
        const queue = this.queues.get(this.clientId) ?? [];
        queue.push({ mutation, settle: settleServer });
        this.queues.set(this.clientId, queue);
        this.publish({ state: next });
        await this.persistQueue(this.clientId);
        this.push([mutation]);
        return { type: "ok" };
      }),
    );
    return { client, server };
  }

  close() {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.stopHeartbeat();
    this.socket?.close(1000, "closed");
    this.options.storage.close();
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.work.then(task);
    this.work = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private publish(next: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }

  /** Recomputes the view: `base` plus every pending mutation that still applies. */
  private async rebuild(ready = true) {
    const view = cloneState(this.base);
    if (view.schema) {
      for (const queue of this.queues.values()) {
        for (const pending of queue) {
          const draft = cloneState(view);
          try {
            await runMutation(
              memoryTx(draft, Date.now()),
              pending.mutation.name,
              pending.mutation.args,
            );
            Object.assign(view, draft);
          } catch {
            // No longer applies here; the server decides.
          }
        }
      }
    }
    this.publish({ state: view, ready: this.snapshot.ready || ready });
  }

  private async persistQueue(clientId: string) {
    const queue = this.queues.get(clientId) ?? [];
    await this.options.storage
      .saveQueue(
        clientId,
        queue.map((pending) => pending.mutation),
      )
      .catch(() => undefined);
  }

  private async applySync(parts: Extract<ServerMessage, { t: "sync" }>[]) {
    const last = parts[parts.length - 1];
    const reset = Boolean(parts[0].reset);
    if (reset) this.base = emptyState();
    for (const part of parts) applyChanges(this.base, part);
    this.base.version = last.version;
    // One write for the whole sync, so a closed tab can't leave half a
    // snapshot saved under the final version.
    await this.options.storage
      .saveChanges(mergeChanges(parts), last.version, reset)
      .catch(() => undefined);
    for (const [clientId, lmid] of Object.entries(last.lmids)) {
      const queue = this.queues.get(clientId);
      if (!queue) continue;
      const done = queue.filter((pending) => pending.mutation.id <= lmid);
      if (!done.length) continue;
      this.queues.set(
        clientId,
        queue.filter((pending) => pending.mutation.id > lmid),
      );
      for (const pending of done) {
        pending.settle(
          pending.rejection
            ? { type: "error", error: { message: pending.rejection } }
            : { type: "ok" },
        );
      }
      if (clientId === this.clientId) {
        this.nextId = Math.max(this.nextId, lmid + 1);
      }
      await this.persistQueue(clientId);
    }
    if (last.lmids[this.clientId] !== undefined) {
      this.nextId = Math.max(this.nextId, last.lmids[this.clientId] + 1);
    }
    await this.rebuild();
  }

  // -------------------------------------------------------------------------
  // Connection
  // -------------------------------------------------------------------------

  private signedOut() {
    this.closed = true;
    this.publish({ status: "offline" });
    this.options.onUnauthorized?.();
  }

  private retry() {
    this.publish({ status: "offline" });
    this.failures += 1;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      500 * 2 ** Math.min(this.failures, 6),
    );
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }

  private async connect() {
    if (this.closed) return;
    const Socket = this.options.WebSocket ?? WebSocket;
    this.publish({ status: "connecting" });
    let token: string | null;
    const refresh = this.refreshToken;
    this.refreshToken = false;
    try {
      token =
        typeof this.options.token === "string"
          ? this.options.token
          : await this.options.token({ refresh });
    } catch {
      // Couldn't reach the server to refresh it; try again later.
      if (!this.closed) this.retry();
      return;
    }
    if (this.closed) return;
    if (!token) return this.signedOut();
    let opened = false;
    let received = false;
    const socket = new Socket(this.options.url, [SYNC_PROTOCOL, token]);
    this.socket = socket;
    socket.addEventListener("open", () => {
      opened = true;
      this.failures = 0;
      this.partial = [];
      this.send({
        t: "hello",
        version: this.base.version,
        clientIds: [...this.queues.keys()],
      });
      // Everything not yet confirmed goes again; the server skips repeats.
      this.push(
        [...this.queues.values()].flatMap((queue) =>
          queue.map((pending) => pending.mutation),
        ),
      );
      this.startHeartbeat();
    });
    socket.addEventListener("message", (event) => {
      received = true;
      this.receive(String(event.data));
    });
    socket.addEventListener("close", (event) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.stopHeartbeat();
      if (this.closed) return;
      if (event.code === ACCOUNT_DELETED) return this.signedOut();
      if (event.code === TOKEN_EXPIRED) {
        // A provider can get a new token; a fixed one is simply no good,
        // and neither is a just-refreshed one the server refused outright.
        if (typeof this.options.token === "string" || (refresh && !received)) {
          return this.signedOut();
        }
        this.refreshToken = true;
        this.publish({ status: "offline" });
        void this.connect();
        return;
      }
      if (!opened && (this.failures + 1) % 3 === 0) {
        void this.options.checkSession?.().then((valid) => {
          if (!valid && !this.closed) {
            clearTimeout(this.reconnectTimer);
            this.signedOut();
          }
        });
      }
      this.retry();
    });
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      this.send({ t: "ping" });
      clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        // No answer: treat the socket as dead and reconnect.
        this.socket?.close(4000, "timeout");
      }, PONG_TIMEOUT_MS);
    }, PING_MS);
  }

  private stopHeartbeat() {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
  }

  private send(message: ClientMessage) {
    const socket = this.socket;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify(message));
  }

  private push(mutations: Mutation[]) {
    for (let start = 0; start < mutations.length; start += PUSH_BATCH) {
      this.send({
        t: "push",
        mutations: mutations.slice(start, start + PUSH_BATCH),
      });
    }
  }

  private receive(raw: string) {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    switch (message.t) {
      case "sync": {
        this.partial.push(message);
        if (message.partial) return;
        const parts = this.partial;
        this.partial = [];
        void this.serial(() => this.applySync(parts)).then(() => {
          if (this.snapshot.status !== "online") {
            this.publish({ status: "online" });
          }
        });
        return;
      }
      case "rejected": {
        const pending = this.queues
          .get(message.clientId)
          ?.find((item) => item.mutation.id === message.mutationId);
        if (pending) pending.rejection = message.message;
        this.options.onRejected?.(message.message);
        return;
      }
      case "pong":
        clearTimeout(this.pongTimer);
        return;
      case "error":
        console.warn(`[superpaper] sync: ${message.message}`);
        return;
    }
  }
}

/** One change set from the parts of a split sync. */
function mergeChanges(parts: Changes[]): Changes {
  const merged: Changes = {};
  const deleted: NonNullable<Changes["deleted"]> = {};
  for (const part of parts) {
    if (part.schema) merged.schema = part.schema;
    for (const key of ["records", "links", "views"] as const) {
      const rows = part[key];
      if (rows?.length) {
        (merged[key] as unknown[]) = [
          ...((merged[key] as unknown[] | undefined) ?? []),
          ...rows,
        ];
      }
      const gone = part.deleted?.[key];
      if (gone?.length) deleted[key] = [...(deleted[key] ?? []), ...gone];
    }
  }
  if (Object.keys(deleted).length) merged.deleted = deleted;
  return merged;
}
