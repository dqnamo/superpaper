"use client";

import { useMemo } from "react";
import type { SchemaSpec } from "@/lib/schema/spec";
import type { MutationResult, SyncClient } from "@/lib/sync/client";
import { type Dataset, evaluateQuery } from "./engine";
import { normalizeDataQuery, type QueryObject } from "./query";
import {
  chunksToOperations,
  type TxBuilders,
  type TxChunk,
  transactionBuilder,
} from "./tx";

export { chunksToOperations, type TxChunk, transactionBuilder };

/**
 * The browser's handle on a workspace. Reads run SuperQL over the synced
 * copy (lib/sync/client.ts), so they are instant and work offline; writes
 * apply locally at once and are confirmed (or rolled back) by the server
 * shortly after.
 */

export type QueryResult = {
  data?: Record<string, Record<string, unknown>[]>;
  isLoading: boolean;
  error?: Error;
};

/** Turns a mutation's client and server outcomes into errors. */
async function settle(
  result: MutationResult,
  onServerError: (message: string) => void,
) {
  void result.server.then((outcome) => {
    if (outcome.type === "error") {
      onServerError(outcome.error.message || "The server rejected a change.");
    }
  });
  const local = await result.client;
  if (local.type === "error") {
    throw new Error(local.error.message || "Could not save the change.");
  }
}

export type DataClient = {
  useQuery(query: Record<string, unknown> | null): QueryResult;
  queryOnce(query: Record<string, unknown>): Promise<{ data: unknown }>;
  transact(chunks: TxChunk | TxChunk[]): Promise<void>;
  tx: TxBuilders;
};

export type WorkspaceData = {
  schema: SchemaSpec;
  dataset: Dataset;
  views: Record<string, unknown>[];
  isLoading: boolean;
};

export function createDataClient(
  sync: Pick<SyncClient, "mutate">,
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
      await settle(sync.mutate("data.transact", { operations }), onServerError);
    },
    tx: transactionBuilder(),
  };
}
