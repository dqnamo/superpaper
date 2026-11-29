import type { SchemaSpec } from "@/lib/schema/spec";

/**
 * The sync protocol between a browser and its Workspace Durable Object, over
 * one WebSocket.
 *
 * Every row the server stores carries the workspace version at which it last
 * changed, and deletions leave tombstones with theirs. A browser that has
 * seen everything up to version `v` asks for what changed after `v`; a
 * browser with nothing (or with a copy older than the last reset) gets a full
 * snapshot.
 *
 * Writes are named mutations from lib/sync/mutators.ts, numbered per client.
 * The browser applies them to its own copy at once; the server applies them
 * again, in order, and reports the last one it has processed for each client
 * (`lmids`). Once a mutation is processed, its effect (or, if the server
 * rejected it, its absence) is in the synced rows, so the browser drops it.
 */

export const SYNC_PROTOCOL = "superpaper-sync-1";

export type SchemaRow = { spec: SchemaSpec; updatedAt: number };

export type RecordRow = {
  id: string;
  entity: string;
  data: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type LinkRow = {
  id: string;
  link: string;
  sourceId: string;
  targetId: string;
  createdAt: number;
};

export type ViewRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  query: Record<string, unknown>;
  parameters: Record<string, unknown> | null;
  createdAt: number;
  updatedAt: number;
};

export type Mutation = {
  clientId: string;
  /** 1, 2, 3… per client, in the order the browser made them. */
  id: number;
  name: MutationName;
  args: unknown;
};

export type MutationName = "data.transact" | "views.save" | "views.delete";

export type ClientMessage =
  | {
      t: "hello";
      /** The last version this browser has fully applied; 0 for none. */
      version: number;
      /** Clients whose mutations this socket sends (this tab and any it adopted). */
      clientIds: string[];
    }
  | { t: "push"; mutations: Mutation[] }
  | { t: "ping" };

export type Changes = {
  schema?: SchemaRow;
  records?: RecordRow[];
  links?: LinkRow[];
  views?: ViewRow[];
  deleted?: { records?: string[]; links?: string[]; views?: string[] };
};

export type ServerMessage =
  | ({
      t: "sync";
      /** The version the browser is at once it has applied this message. */
      version: number;
      /** Replace everything with what follows instead of applying a delta. */
      reset?: true;
      /** More parts of the same sync follow; apply them all together. */
      partial?: true;
      lmids: Record<string, number>;
    } & Changes)
  | {
      t: "rejected";
      clientId: string;
      mutationId: number;
      status: number;
      message: string;
    }
  | { t: "pong" }
  | { t: "error"; message: string };
