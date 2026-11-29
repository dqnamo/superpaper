import type { RecordStore, StoreLink } from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import type { MutationTx, ViewStore } from "./mutators";
import type {
  Changes,
  LinkRow,
  RecordRow,
  SchemaRow,
  ViewRow,
} from "./protocol";

/** A copy of one workspace, as the browser holds it. Rows are immutable. */
export type WorkspaceState = {
  version: number;
  schema?: SchemaRow;
  records: Map<string, RecordRow>;
  links: Map<string, LinkRow>;
  views: Map<string, ViewRow>;
};

export function emptyState(): WorkspaceState {
  return {
    version: 0,
    records: new Map(),
    links: new Map(),
    views: new Map(),
  };
}

/** A copy that can be changed without touching `state`. */
export function cloneState(state: WorkspaceState): WorkspaceState {
  return {
    version: state.version,
    schema: state.schema,
    records: new Map(state.records),
    links: new Map(state.links),
    views: new Map(state.views),
  };
}

/** Applies synced changes in place. Deletions go first, so a re-created row survives. */
export function applyChanges(state: WorkspaceState, changes: Changes) {
  for (const id of changes.deleted?.records ?? []) state.records.delete(id);
  for (const id of changes.deleted?.links ?? []) state.links.delete(id);
  for (const id of changes.deleted?.views ?? []) state.views.delete(id);
  if (changes.schema) state.schema = changes.schema;
  for (const row of changes.records ?? []) state.records.set(row.id, row);
  for (const row of changes.links ?? []) state.links.set(row.id, row);
  for (const row of changes.views ?? []) state.views.set(row.id, row);
}

function toStoreLink(row: LinkRow): StoreLink {
  return {
    id: row.id,
    link: row.link,
    sourceId: row.sourceId,
    targetId: row.targetId,
  };
}

/**
 * A mutation transaction over an in-memory state, which it changes in place.
 * Behaves like the Durable Object's SQLite store, including deleting a
 * record's links with it (the foreign keys there).
 */
export function memoryTx(state: WorkspaceState, now: number): MutationTx {
  if (!state.schema) throw new HttpError(409, "The workspace is not ready.");
  const records: RecordStore = {
    async getRecord(id) {
      const row = state.records.get(id);
      return row && { id: row.id, entity: row.entity, data: { ...row.data } };
    },
    async recordsOf(entity) {
      return [...state.records.values()]
        .filter((row) => row.entity === entity)
        .map((row) => ({ id: row.id, entity: row.entity, data: row.data }));
    },
    async insertRecord(record) {
      if (state.records.has(record.id)) {
        throw new HttpError(409, `Record ${record.id} already exists.`);
      }
      state.records.set(record.id, {
        id: record.id,
        entity: record.entity,
        data: record.data,
        createdAt: now,
        updatedAt: now,
      });
    },
    async updateRecord(id, data) {
      const row = state.records.get(id);
      if (row) state.records.set(id, { ...row, data, updatedAt: now });
    },
    async deleteRecord(id) {
      state.records.delete(id);
      for (const [linkId, link] of state.links) {
        if (link.sourceId === id || link.targetId === id) {
          state.links.delete(linkId);
        }
      }
    },
    async linksFrom(link, sourceId) {
      return [...state.links.values()]
        .filter((row) => row.link === link && row.sourceId === sourceId)
        .map(toStoreLink);
    },
    async linksTo(link, targetId) {
      return [...state.links.values()]
        .filter((row) => row.link === link && row.targetId === targetId)
        .map(toStoreLink);
    },
    async insertLink(row) {
      state.links.set(row.id, { ...row, createdAt: now });
    },
    async deleteLink(id) {
      state.links.delete(id);
    },
  };
  const views: ViewStore = {
    async get(id) {
      return state.views.get(id);
    },
    async bySlug(slug) {
      return [...state.views.values()].find((view) => view.slug === slug);
    },
    async put(row) {
      state.views.set(row.id, row);
    },
    async delete(id) {
      state.views.delete(id);
    },
  };
  return { schema: state.schema.spec, records, views, now };
}
