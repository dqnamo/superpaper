/**
 * Writes as the browser builds them: `tx.notes[id].update({...})` chunks,
 * turned into the operations `data.transact` takes. Shared by the web app
 * (./client.ts) and the SDK (packages/react).
 */

export type TxChunk = {
  action: "upsert" | "merge" | "delete" | "link" | "unlink";
  entity: string;
  id: string;
  data?: Record<string, unknown>;
  label?: string;
  targetIds?: string | string[];
};

export type TxBuilder = {
  update(data: Record<string, unknown>): TxChunk;
  merge(data: Record<string, unknown>): TxChunk;
  delete(): TxChunk;
  link(links: Record<string, string | string[]>): TxChunk;
  unlink(links: Record<string, string | string[]>): TxChunk;
};

/** `tx[entity][id]`: one builder per record. */
export type TxBuilders = Record<string, Record<string, TxBuilder>>;

/** Builder for `client.tx[entity][id].update(...)`-style writes. */
export function transactionBuilder(): TxBuilders {
  return new Proxy({} as TxBuilders, {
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
export function toJson(value: unknown): unknown {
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
