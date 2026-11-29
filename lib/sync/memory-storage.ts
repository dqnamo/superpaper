import type { SyncStorage } from "./client";
import { applyChanges, emptyState, type WorkspaceState } from "./memory";
import type { Mutation } from "./protocol";

/** A SyncStorage in memory, shared by every client given the same `shared`. */
export function memoryStorage(
  shared: {
    base: WorkspaceState;
    queues: Record<string, Mutation[]>;
    alive: Set<string>;
  } = { base: emptyState(), queues: {}, alive: new Set() },
): SyncStorage & { shared: typeof shared } {
  return {
    shared,
    async load() {
      return {
        base: {
          ...shared.base,
          records: new Map(shared.base.records),
          links: new Map(shared.base.links),
          views: new Map(shared.base.views),
        },
        queues: structuredClone(shared.queues),
      };
    },
    async saveChanges(changes, version, reset) {
      if (reset) shared.base = emptyState();
      applyChanges(shared.base, changes);
      shared.base.version = version;
    },
    async saveQueue(clientId, mutations) {
      if (mutations.length)
        shared.queues[clientId] = structuredClone(mutations);
      else delete shared.queues[clientId];
    },
    async adoptOrphans(clientIds) {
      const adopted = clientIds.filter((id) => !shared.alive.has(id));
      for (const id of adopted) shared.alive.add(id);
      return adopted;
    },
    close() {},
  };
}
