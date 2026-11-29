import type { StoredLink, StoredRecord } from "@/lib/data/engine";
import type {
  RecordStore,
  StoreLink,
  StoreRecord,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import type { SchemaSpec } from "@/lib/schema/spec";
import type { MutationTx, ViewStore } from "@/lib/sync/mutators";
import type {
  Changes,
  LinkRow,
  RecordRow,
  SchemaRow,
  ViewRow,
} from "@/lib/sync/protocol";

type RecordSql = {
  id: string;
  entity: string;
  data: string;
  created_at: number;
  updated_at: number;
};

type LinkSql = {
  id: string;
  link: string;
  source_id: string;
  target_id: string;
  created_at: number;
};

type ViewSql = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  query: string;
  parameters: string | null;
  created_at: number;
  updated_at: number;
};

const RECORD_COLUMNS = "id, entity, data, created_at, updated_at";
const LINK_COLUMNS = "id, link, source_id, target_id, created_at";
const VIEW_COLUMNS =
  "id, slug, name, description, query, parameters, created_at, updated_at";

export function toRecordRow(row: RecordSql): RecordRow {
  return {
    id: row.id,
    entity: row.entity,
    data: JSON.parse(row.data) as Record<string, unknown>,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toLinkRow(row: LinkSql): LinkRow {
  return {
    id: row.id,
    link: row.link,
    sourceId: row.source_id,
    targetId: row.target_id,
    createdAt: row.created_at,
  };
}

export function toViewRow(row: ViewSql): ViewRow {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    query: JSON.parse(row.query) as Record<string, unknown>,
    parameters: row.parameters
      ? (JSON.parse(row.parameters) as Record<string, unknown>)
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toStoreLink(row: LinkSql): StoreLink {
  return {
    id: row.id,
    link: row.link,
    sourceId: row.source_id,
    targetId: row.target_id,
  };
}

function first<T extends Record<string, SqlStorageValue>>(
  sql: SqlStorage,
  query: string,
  ...bindings: unknown[]
): T | undefined {
  return sql.exec<T>(query, ...bindings).toArray()[0];
}

/** `RecordStore` over the object's SQLite. Synchronous underneath. */
export function sqliteRecordStore(
  sql: SqlStorage,
  now: () => number = Date.now,
): RecordStore {
  const storeRecord = (row: RecordSql): StoreRecord => ({
    id: row.id,
    entity: row.entity,
    data: JSON.parse(row.data) as Record<string, unknown>,
  });
  return {
    async getRecord(id) {
      const row = first<RecordSql>(
        sql,
        `select ${RECORD_COLUMNS} from records where id = ?`,
        id,
      );
      return row ? storeRecord(row) : undefined;
    },
    async recordsOf(entity) {
      return sql
        .exec<RecordSql>(
          `select ${RECORD_COLUMNS} from records where entity = ?`,
          entity,
        )
        .toArray()
        .map(storeRecord);
    },
    async insertRecord(record) {
      if (
        first(sql, "select 1 as found from records where id = ?", record.id)
      ) {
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
        .exec<LinkSql>(
          `select ${LINK_COLUMNS} from record_links where link = ? and source_id = ?`,
          link,
          sourceId,
        )
        .toArray()
        .map(toStoreLink);
    },
    async linksTo(link, targetId) {
      return sql
        .exec<LinkSql>(
          `select ${LINK_COLUMNS} from record_links where link = ? and target_id = ?`,
          link,
          targetId,
        )
        .toArray()
        .map(toStoreLink);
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

export function readView(
  sql: SqlStorage,
  column: "id" | "slug",
  value: string,
) {
  const row = first<ViewSql>(
    sql,
    `select ${VIEW_COLUMNS} from views where ${column} = ?`,
    value,
  );
  return row && toViewRow(row);
}

export function readViews(sql: SqlStorage): ViewRow[] {
  return sql
    .exec<ViewSql>(`select ${VIEW_COLUMNS} from views order by created_at desc`)
    .toArray()
    .map(toViewRow);
}

export function putView(sql: SqlStorage, row: ViewRow) {
  sql.exec(
    `insert into views (${VIEW_COLUMNS}) values (?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (id) do update set
       slug = excluded.slug,
       name = excluded.name,
       description = excluded.description,
       query = excluded.query,
       parameters = excluded.parameters,
       updated_at = excluded.updated_at`,
    row.id,
    row.slug,
    row.name,
    row.description,
    JSON.stringify(row.query),
    row.parameters == null ? null : JSON.stringify(row.parameters),
    row.createdAt,
    row.updatedAt,
  );
}

export function sqliteViewStore(sql: SqlStorage): ViewStore {
  return {
    async get(id) {
      return readView(sql, "id", id);
    },
    async bySlug(slug) {
      return readView(sql, "slug", slug);
    },
    async put(row) {
      putView(sql, row);
    },
    async delete(id) {
      sql.exec("delete from views where id = ?", id);
    },
  };
}

export function sqliteMutationTx(
  sql: SqlStorage,
  schema: SchemaSpec,
  now = Date.now(),
): MutationTx {
  return {
    schema,
    records: sqliteRecordStore(sql, () => now),
    views: sqliteViewStore(sql),
    now,
  };
}

function placeholders(values: unknown[]) {
  return values.map(() => "?").join(", ");
}

/** Records of `entities`, in the shape the SuperQL evaluator reads. */
export function loadRecords(
  sql: SqlStorage,
  entities: Iterable<string>,
): StoredRecord[] {
  const names = [...entities];
  if (names.length === 0) return [];
  return sql
    .exec<RecordSql>(
      `select ${RECORD_COLUMNS} from records
       where entity in (${placeholders(names)})`,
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
    .exec<LinkSql>(
      `select ${LINK_COLUMNS} from record_links
       where link in (${placeholders(names)})`,
      ...names,
    )
    .toArray()
    .map((row) => ({
      link: row.link,
      sourceId: row.source_id,
      targetId: row.target_id,
    }));
}

export function readSchemaRow(sql: SqlStorage): SchemaRow | undefined {
  const row = first<{ spec: string; updated_at: number }>(
    sql,
    "select spec, updated_at from workspace_schema where id = 1",
  );
  return row && { spec: JSON.parse(row.spec), updatedAt: row.updated_at };
}

/** Everything that changed after `since` (or everything, for 0). */
export function changesSince(sql: SqlStorage, since: number): Changes {
  const changes: Changes = {};
  const schema = first<{ spec: string; updated_at: number }>(
    sql,
    "select spec, updated_at from workspace_schema where id = 1 and version > ?",
    since,
  );
  if (schema) {
    changes.schema = {
      spec: JSON.parse(schema.spec),
      updatedAt: schema.updated_at,
    };
  }
  const records = sql
    .exec<RecordSql>(
      `select ${RECORD_COLUMNS} from records where version > ?`,
      since,
    )
    .toArray()
    .map(toRecordRow);
  const links = sql
    .exec<LinkSql>(
      `select ${LINK_COLUMNS} from record_links where version > ?`,
      since,
    )
    .toArray()
    .map(toLinkRow);
  const views = sql
    .exec<ViewSql>(`select ${VIEW_COLUMNS} from views where version > ?`, since)
    .toArray()
    .map(toViewRow);
  if (records.length) changes.records = records;
  if (links.length) changes.links = links;
  if (views.length) changes.views = views;
  if (since > 0) {
    const deleted: NonNullable<Changes["deleted"]> = {};
    for (const row of sql
      .exec<{ kind: string; id: string }>(
        "select kind, id from tombstones where version > ?",
        since,
      )
      .toArray()) {
      const key =
        row.kind === "record"
          ? "records"
          : row.kind === "link"
            ? "links"
            : "views";
      deleted[key] = [...(deleted[key] ?? []), row.id];
    }
    if (Object.keys(deleted).length) changes.deleted = deleted;
  }
  return changes;
}

export function isEmptyChanges(changes: Changes): boolean {
  return (
    !changes.schema &&
    !changes.records?.length &&
    !changes.links?.length &&
    !changes.views?.length &&
    !changes.deleted
  );
}
