"use client";

import type { Zero } from "@rocicorp/zero";
import { useMemo } from "react";
import type { SchemaSpec } from "@/lib/schema/spec";
import { parseViewRecord, sortViews, type ViewSpec } from "@/lib/views/spec";
import { mutators, type SaveViewArgs } from "@/lib/zero/mutators";
import { type Dataset, evaluateQuery } from "./engine";
import { normalizeDataQuery, type QueryObject } from "./query";

/**
 * The browser's handle on a workspace. Reads run SuperQL over the rows Zero
 * has synced, so they are instant and work offline; writes apply locally at
 * once and are confirmed (or rolled back) by the server shortly after.
 */

export type QueryResult = {
  data?: Record<string, Record<string, unknown>[]>;
  isLoading: boolean;
  error?: Error;
};

export type TxChunk = {
  action: "upsert" | "merge" | "delete" | "link" | "unlink";
  entity: string;
  id: string;
  data?: Record<string, unknown>;
  label?: string;
  targetIds?: string | string[];
};

type TxBuilder = {
  update(data: Record<string, unknown>): TxChunk;
  merge(data: Record<string, unknown>): TxChunk;
  delete(): TxChunk;
  link(links: Record<string, string | string[]>): TxChunk;
  unlink(links: Record<string, string | string[]>): TxChunk;
};

export type DataClient = {
  useQuery(query: Record<string, unknown> | null): QueryResult;
  queryOnce(query: Record<string, unknown>): Promise<{ data: unknown }>;
  transact(chunks: TxChunk | TxChunk[]): Promise<void>;
  tx: Record<string, Record<string, TxBuilder>>;
  useViews(): { views: ViewSpec[]; isLoading: boolean };
  saveView(view: SaveViewArgs): Promise<void>;
  deleteView(id: string): Promise<void>;
};

/** Builder for `client.tx[entity][id].update(...)`-style writes. */
export function transactionBuilder(): DataClient["tx"] {
  return new Proxy({} as DataClient["tx"], {
    get(_, entity: string) {
      return new Proxy({} as Record<string, TxBuilder>, {
        get(__, id: string): TxBuilder {
          const relations = (
            action: "link" | "unlink",
            links: Record<string, string | string[]>,
          ) => {
            const [label, targetIds] = Object.entries(links)[0] ?? [];
            return { action, entity, id, label, targetIds };
          };
          return {
            update: (data) => ({ action: "upsert", entity, id, data }),
            merge: (data) => ({ action: "merge", entity, id, data }),
            delete: () => ({ action: "delete", entity, id }),
            link: (links) => relations("link", links),
            unlink: (links) => relations("unlink", links),
          };
        },
      });
    },
  });
}

/** Dates become ISO strings and `undefined` disappears, for JSON args. */
function toJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, toJson(item)]),
    );
  }
  return value;
}

export function chunksToOperations(chunks: TxChunk[]) {
  return chunks.flatMap((chunk) => {
    if (chunk.action === "link" || chunk.action === "unlink") {
      // Pickers use "" for "no relation"; it is not a target.
      const targetIds = (
        Array.isArray(chunk.targetIds) ? chunk.targetIds : [chunk.targetIds]
      ).filter((id): id is string => Boolean(id));
      if (!chunk.label || targetIds.length === 0) return [];
      return [
        {
          action: chunk.action,
          entity: chunk.entity,
          id: chunk.id,
          label: chunk.label,
          targetIds,
        },
      ];
    }
    if (chunk.action === "delete") {
      return [{ action: "delete", entity: chunk.entity, id: chunk.id }];
    }
    return [
      {
        action: chunk.action,
        entity: chunk.entity,
        id: chunk.id,
        data: toJson(chunk.data ?? {}),
      },
    ];
  });
}

/** Turns a mutation's client and server outcomes into errors. */
async function settle(
  result: {
    client: Promise<{ type: string; error?: { message?: string } }>;
    server: Promise<{ type: string; error?: { message?: string } }>;
  },
  onServerError: (message: string) => void,
) {
  void result.server.then((outcome) => {
    if (outcome.type === "error") {
      onServerError(outcome.error?.message ?? "The server rejected a change.");
    }
  });
  const local = await result.client;
  if (local.type === "error") {
    throw new Error(local.error?.message ?? "Could not save the change.");
  }
}

export type WorkspaceData = {
  schema: SchemaSpec;
  dataset: Dataset;
  views: Record<string, unknown>[];
  isLoading: boolean;
};

export function createDataClient(
  zero: Zero,
  current: () => WorkspaceData,
  useWorkspaceData: () => WorkspaceData,
  onServerError: (message: string) => void,
): DataClient {
  const run = (data: WorkspaceData, query: Record<string, unknown>) =>
    evaluateQuery(
      data.schema,
      data.dataset,
      normalizeDataQuery(data.schema, query) as QueryObject,
    );
  return {
    useQuery(query) {
      const data = useWorkspaceData();
      const key = query ? JSON.stringify(query) : "";
      // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the serialized query
      return useMemo((): QueryResult => {
        if (!query) return { isLoading: false, data: {} };
        try {
          return { isLoading: data.isLoading, data: run(data, query) };
        } catch (error) {
          return {
            isLoading: false,
            error: error instanceof Error ? error : new Error(String(error)),
          };
        }
      }, [data, key]);
    },
    async queryOnce(query) {
      return { data: run(current(), query) };
    },
    async transact(input) {
      const chunks = Array.isArray(input) ? input : [input];
      const operations = chunksToOperations(chunks);
      if (operations.length === 0) return;
      await settle(
        zero.mutate(
          mutators.data.transact({ operations: operations as never }),
        ) as never,
        onServerError,
      );
    },
    tx: transactionBuilder(),
    useViews() {
      const data = useWorkspaceData();
      return useMemo(
        () => ({
          views: sortViews(data.views.map(parseViewRecord)),
          isLoading: data.isLoading && data.views.length === 0,
        }),
        [data],
      );
    },
    async saveView(view) {
      await settle(
        zero.mutate(mutators.views.save(toJson(view) as SaveViewArgs)) as never,
        onServerError,
      );
    },
    async deleteView(id) {
      await settle(
        zero.mutate(mutators.views.delete({ id })) as never,
        onServerError,
      );
    },
  };
}
