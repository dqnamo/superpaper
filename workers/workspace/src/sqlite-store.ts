import type { StoredLink, StoredRecord } from "@/lib/data/engine";
import type {
  RecordStore,
  StoreLink,
  StoreRecord,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";

/**
 * The workspace tables inside one person's Durable Object. They mirror the
 * Postgres workspace tables without `user_id`: the whole database belongs to
 * one person, so every row is theirs.
 */
export const WORKSPACE_DDL = `
  create table if not exists workspace_schema (
    id integer primary key check (id = 1),
    spec text not null,
    fingerprint text not null,
    updated_at integer not null
  );

  create table if not exists records (
    id text primary key,
    entity text not null,
    data text not null default '{}',
    created_at integer not null,
    updated_at integer not null
  );
  create index if not exists records_entity_idx
    on records (entity, created_at desc);

  create table if not exists record_links (
    id text primary key,
    link text not null,
    source_id text not null references records (id) on delete cascade,
    target_id text not null references records (id) on delete cascade,
    created_at integer not null,
    unique (link, source_id, target_id)
  );
  create index if not exists record_links_source_idx
    on record_links (link, source_id);
  create index if not exists record_links_target_idx
    on record_links (link, target_id);

  create table if not exists views (
    id text primary key,
    slug text not null unique,
    name text not null,
    description text,
    query text not null,
    parameters text,
    created_at integer not null,
    updated_at integer not null
  );
`;

type RecordRow = {
  id: string;
  entity: string;
  data: string;
  created_at: number;
};

type LinkRow = {
  id: string;
  link: string;
  source_id: string;
  target_id: string;
};

function toRecord(row: RecordRow): StoreRecord {
  return {
    id: row.id,
    entity: row.entity,
    data: JSON.parse(row.data) as Record<string, unknown>,
  };
}

function toLink(row: LinkRow): StoreLink {
  return {
    id: row.id,
    link: row.link,
    sourceId: row.source_id,
    targetId: row.target_id,
  };
}

/**
 * `RecordStore` over the Durable Object's SQLite. Every call is synchronous
 * underneath; the interface is async only because the Zero store is.
 */
export function sqliteRecordStore(
  sql: SqlStorage,
  now: () => number = Date.now,
): RecordStore {
  const one = <T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: unknown[]
  ) => sql.exec<T>(query, ...bindings).toArray()[0];
  return {
    async getRecord(id) {
      const row = one<RecordRow>(
        "select id, entity, data, created_at from records where id = ?",
        id,
      );
      return row ? toRecord(row) : undefined;
    },
    async recordsOf(entity) {
      return sql
        .exec<RecordRow>(
          "select id, entity, data, created_at from records where entity = ?",
          entity,
        )
        .toArray()
        .map(toRecord);
    },
    async insertRecord(record) {
      if (one("select 1 as found from records where id = ?", record.id)) {
        throw new HttpError(409, `Record ${record.id} already exists.`);
      }
      const at = now();
      sql.exec(
        "insert into records (id, entity, data, created_at, updated_at) values (?, ?, ?, ?, ?)",
        record.id,
        record.entity,
        JSON.stringify(record.data),
        at,
        at,
      );
    },
    async updateRecord(id, data) {
      sql.exec(
        "update records set data = ?, updated_at = ? where id = ?",
        JSON.stringify(data),
        now(),
        id,
      );
    },
    async deleteRecord(id) {
      sql.exec("delete from records where id = ?", id);
    },
    async linksFrom(link, sourceId) {
      return sql
        .exec<LinkRow>(
          "select id, link, source_id, target_id from record_links where link = ? and source_id = ?",
          link,
          sourceId,
        )
        .toArray()
        .map(toLink);
    },
    async linksTo(link, targetId) {
      return sql
        .exec<LinkRow>(
          "select id, link, source_id, target_id from record_links where link = ? and target_id = ?",
          link,
          targetId,
        )
        .toArray()
        .map(toLink);
    },
    async insertLink(row) {
      sql.exec(
        "insert into record_links (id, link, source_id, target_id, created_at) values (?, ?, ?, ?, ?)",
        row.id,
        row.link,
        row.sourceId,
        row.targetId,
        now(),
      );
    },
    async deleteLink(id) {
      sql.exec("delete from record_links where id = ?", id);
    },
  };
}

/** Records of `entities`, in the shape the SuperQL evaluator reads. */
export function loadRecords(
  sql: SqlStorage,
  entities: Iterable<string>,
): StoredRecord[] {
  const names = [...entities];
  if (names.length === 0) return [];
  return sql
    .exec<RecordRow>(
      `select id, entity, data, created_at from records
       where entity in (${names.map(() => "?").join(", ")})`,
      ...names,
    )
    .toArray()
    .map((row) => ({
      id: row.id,
      entity: row.entity,
      data: JSON.parse(row.data) as Record<string, unknown>,
      createdAt: row.created_at,
    }));
}

/** Links of the named LinkSpecs, in the shape the evaluator reads. */
export function loadLinks(
  sql: SqlStorage,
  links: Iterable<string>,
): StoredLink[] {
  const names = [...links];
  if (names.length === 0) return [];
  return sql
    .exec<LinkRow>(
      `select id, link, source_id, target_id from record_links
       where link in (${names.map(() => "?").join(", ")})`,
      ...names,
    )
    .toArray()
    .map((row) => ({
      link: row.link,
      sourceId: row.source_id,
      targetId: row.target_id,
    }));
}
