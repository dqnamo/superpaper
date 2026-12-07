import { checkConstraints, validatePayload } from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import {
  type Actor,
  actorId,
  type ChangeContext,
  type ChangeCounts,
  type ChangeKind,
  type ChangeRow,
  type ChangeSummary,
  type ChangeVia,
  HISTORY_RETENTION_DAYS,
  type HistoryPage,
  historyQuerySchema,
  type RowKind,
  type RowOp,
  type UndoResult,
} from "@/lib/history/spec";
import type { SchemaSpec } from "@/lib/schema/spec";
import { LINK_JSON, RECORD_JSON, rowJson, VIEW_JSON } from "./ddl";
import { sqliteRecordStore } from "./store";

/**
 * Change history. The triggers in ./ddl.ts note every row a write touches,
 * before and after, under the write's version; `recordChange` then files
 * the write as a change, with who made it. Undoing a change puts its rows
 * back as they were before it, as a new change, so undos can be undone.
 */

const RETENTION_MS = HISTORY_RETENTION_DAYS * 86_400_000;
const ROWS_PER_CHANGE = 50;

type ChangeSql = {
  version: number;
  at: number;
  actor_id: string;
  actor: string;
  via: string;
  kind: string;
  undoes: string | null;
  undone_by: number | null;
};

type RowSql = {
  version: number;
  kind: RowKind;
  id: string;
  name: string;
  before: string | null;
  after: string | null;
};

const TABLES: Record<RowKind, { table: string; json: string }> = {
  record: { table: "records", json: RECORD_JSON },
  link: { table: "record_links", json: LINK_JSON },
  view: { table: "views", json: VIEW_JSON },
};

function currentJson(sql: SqlStorage, kind: RowKind, id: string) {
  const { table, json } = TABLES[kind];
  return (
    sql
      .exec<{ json: string }>(
        `select ${rowJson(json, "t")} as json from ${table} t where t.id = ?`,
        id,
      )
      .toArray()[0]?.json ?? null
  );
}

/**
 * Files the current write as a change, if it changed anything. Called at
 * the end of every write, inside its transaction.
 */
export function recordChange(
  sql: SqlStorage,
  context: ChangeContext,
  kind: ChangeKind,
  options: { undoes?: number[]; now?: number } = {},
): number | null {
  const { version } = sql
    .exec<{ version: number }>("select version from sync_meta")
    .one();
  // A row created and deleted in the same write, or written back unchanged,
  // didn't change.
  sql.exec(
    `delete from change_rows where version = ?
     and ((before is null and after is null) or before = after)`,
    version,
  );
  const touched = sql
    .exec<{ n: number }>(
      "select count(*) as n from change_rows where version = ?",
      version,
    )
    .one().n;
  if (touched === 0 && kind !== "undo") return null;
  sql.exec(
    `insert into changes (version, at, actor_id, actor, via, kind, undoes)
     values (?, ?, ?, ?, ?, ?, ?)`,
    version,
    options.now ?? Date.now(),
    actorId(context.actor),
    JSON.stringify(context.actor),
    context.via,
    kind,
    options.undoes ? JSON.stringify(options.undoes) : null,
  );
  return version;
}

/** Discards history older than the retention period. */
export function pruneHistory(sql: SqlStorage, now = Date.now()) {
  const cutoff = sql
    .exec<{ version: number | null }>(
      "select max(version) as version from changes where at < ?",
      now - RETENTION_MS,
    )
    .one().version;
  if (cutoff === null) return;
  sql.exec("delete from change_rows where version <= ?", cutoff);
  sql.exec("delete from changes where version <= ?", cutoff);
}

/** Forgets all history, e.g. when the workspace is replaced by an import. */
export function clearHistory(sql: SqlStorage) {
  sql.exec("delete from change_rows; delete from changes;");
}

function opOf(row: Pick<RowSql, "before" | "after">): RowOp {
  if (row.before === null) return "created";
  if (row.after === null) return "deleted";
  return "updated";
}

function toChangeRow(row: RowSql): ChangeRow {
  return {
    kind: row.kind,
    id: row.id,
    name: row.name,
    op: opOf(row),
    before: row.before ? JSON.parse(row.before) : null,
    after: row.after ? JSON.parse(row.after) : null,
  };
}

function summarize(
  sql: SqlStorage,
  changes: ChangeSql[],
  details: boolean,
  allRows = false,
): ChangeSummary[] {
  if (changes.length === 0) return [];
  const versions = changes.map((change) => change.version);
  const marks = versions.map(() => "?").join(", ");
  const groups = sql
    .exec<{
      version: number;
      kind: RowKind;
      name: string;
      created: number;
      deleted: number;
      n: number;
    }>(
      `select version, kind, name, before is null as created,
         after is null as deleted, count(*) as n
       from change_rows where version in (${marks})
       group by version, kind, name, created, deleted`,
      ...versions,
    )
    .toArray();
  return changes.map((change) => {
    const counts: ChangeCounts = {
      created: 0,
      updated: 0,
      deleted: 0,
      linked: 0,
      unlinked: 0,
      views: 0,
    };
    const entities = new Set<string>();
    for (const group of groups) {
      if (group.version !== change.version) continue;
      if (group.kind === "record") {
        entities.add(group.name);
        if (group.created) counts.created += group.n;
        else if (group.deleted) counts.deleted += group.n;
        else counts.updated += group.n;
      } else if (group.kind === "link") {
        if (group.created) counts.linked += group.n;
        else if (group.deleted) counts.unlinked += group.n;
      } else {
        counts.views += group.n;
      }
    }
    const actor = JSON.parse(change.actor) as Actor;
    const summary: ChangeSummary = {
      change: change.version,
      at: new Date(change.at).toISOString(),
      by: { ...actor, actorId: change.actor_id },
      via: change.via as ChangeVia,
      kind: change.kind as ChangeKind,
      counts,
      entities: [...entities].sort(),
      undoneBy: change.undone_by,
      undoes: change.undoes ? (JSON.parse(change.undoes) as number[]) : null,
    };
    if (details) {
      const rows = sql
        .exec<RowSql>(
          `select version, kind, id, name, before, after from change_rows
           where version = ?
           order by case kind when 'record' then 0 when 'link' then 1 else 2 end, id
           ${allRows ? "" : `limit ${ROWS_PER_CHANGE + 1}`}`,
          change.version,
        )
        .toArray();
      summary.rows = rows
        .slice(0, allRows ? undefined : ROWS_PER_CHANGE)
        .map(toChangeRow);
      if (!allRows && rows.length > ROWS_PER_CHANGE) summary.truncated = true;
    }
    return summary;
  });
}

/** One page of history, newest first, or one change with all its rows. */
export function readHistory(
  sql: SqlStorage,
  input: unknown,
  now = Date.now(),
): HistoryPage {
  const parsed = historyQuerySchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid.");
  }
  const query = parsed.data;
  const keptSince = new Date(now - RETENTION_MS).toISOString();
  if (query.change !== undefined) {
    const change = sql
      .exec<ChangeSql>("select * from changes where version = ?", query.change)
      .toArray()[0];
    if (!change) {
      throw new HttpError(
        404,
        `Change ${query.change} not found. History is kept for ${HISTORY_RETENTION_DAYS} days.`,
      );
    }
    return {
      changes: summarize(sql, [change], true, true),
      next: null,
      keptSince,
    };
  }
  const limit = query.limit ?? 20;
  const where: string[] = [];
  const bindings: unknown[] = [];
  if (query.before !== undefined) {
    where.push("c.version < ?");
    bindings.push(query.before);
  }
  if (query.since !== undefined) {
    where.push("c.at >= ?");
    bindings.push(query.since);
  }
  if (query.actor !== undefined) {
    where.push("c.actor_id = ?");
    bindings.push(query.actor);
  }
  if (query.entity !== undefined) {
    where.push(
      `exists (select 1 from change_rows r where r.kind = 'record'
         and r.name = ? and r.version = c.version)`,
    );
    bindings.push(query.entity);
  }
  if (query.record !== undefined) {
    where.push(
      `exists (select 1 from change_rows r where r.kind = 'record'
         and r.id = ? and r.version = c.version)`,
    );
    bindings.push(query.record);
  }
  if (query.deleted) {
    where.push(
      `exists (select 1 from change_rows r where r.version = c.version
         and r.kind = 'record' and r.before is not null and r.after is null)`,
    );
  }
  const changes = sql
    .exec<ChangeSql>(
      `select c.* from changes c
       ${where.length ? `where ${where.join(" and ")}` : ""}
       order by c.version desc limit ?`,
      ...bindings,
      limit + 1,
    )
    .toArray();
  const page = changes.slice(0, limit);
  return {
    changes: summarize(sql, page, Boolean(query.details)),
    next: changes.length > limit ? page[page.length - 1].version : null,
    keptSince,
  };
}

/** The latest change that deleted `recordId` and hasn't been undone. */
export function changeThatDeleted(sql: SqlStorage, recordId: string) {
  const row = sql
    .exec<{ version: number }>(
      `select r.version from change_rows r
       join changes c on c.version = r.version
       where r.kind = 'record' and r.id = ? and r.before is not null
         and r.after is null and c.undone_by is null
       order by r.version desc limit 1`,
      recordId,
    )
    .toArray()[0];
  if (!row) {
    throw new HttpError(
      404,
      `No deletion of ${recordId} to undo in the last ${HISTORY_RETENTION_DAYS} days.`,
    );
  }
  return row.version;
}

type Before = Record<string, unknown>;

function deleteRow(sql: SqlStorage, table: string, id: string): boolean {
  const found = sql
    .exec(`select 1 as found from ${table} where id = ?`, id)
    .toArray().length;
  if (found) sql.exec(`delete from ${table} where id = ?`, id);
  return found > 0;
}

/**
 * Puts the rows of `versions` back as they were before each, newest first.
 * Runs inside a write; throws (rolling it all back) if a row has changed
 * since, unless `force`, or if the result breaks the current schema.
 */
export async function undoChanges(
  sql: SqlStorage,
  schema: SchemaSpec,
  versions: number[],
  options: { force?: boolean; undoVersion: number },
): Promise<Omit<UndoResult, "committed" | "change">> {
  const unique = [...new Set(versions)].sort((a, b) => b - a);
  const changes = unique.map((version) => {
    const change = sql
      .exec<ChangeSql>("select * from changes where version = ?", version)
      .toArray()[0];
    if (!change) {
      throw new HttpError(
        404,
        `Change ${version} not found. History is kept for ${HISTORY_RETENTION_DAYS} days.`,
      );
    }
    if (change.kind === "schema") {
      throw new HttpError(
        400,
        `Change ${version} was a schema change, which can't be undone from history. Change the schema back instead.`,
      );
    }
    if (change.undone_by !== null) {
      throw new HttpError(
        409,
        `Change ${version} was already undone by change ${change.undone_by}. Undo that instead to redo it.`,
      );
    }
    return change;
  });

  const result: Omit<UndoResult, "committed" | "change"> = {
    undone: unique,
    restored: { records: 0, links: 0, views: 0 },
    removed: { records: 0, links: 0, views: 0 },
    skipped: [],
    overwritten: [],
  };
  const touched = new Set<string>();
  const removedRecords = new Set<string>();
  const restoredRecords = new Set<string>();
  const restoredLinks: { id: string; link: string; sourceId: string }[] = [];

  for (const change of changes) {
    const rows = sql
      .exec<RowSql>(
        "select version, kind, id, name, before, after from change_rows where version = ?",
        change.version,
      )
      .toArray();
    const linkIds = new Set(
      rows.filter((row) => row.kind === "link").map((row) => row.id),
    );

    const conflicts = rows.filter((row) => {
      if (currentJson(sql, row.kind, row.id) !== row.after) return true;
      // A record this change created that has since gained links: deleting
      // it would take those with it.
      if (row.kind === "record" && row.before === null) {
        return sql
          .exec<{ id: string }>(
            "select id from record_links where source_id = ? or target_id = ?",
            row.id,
            row.id,
          )
          .toArray()
          .some((link) => !linkIds.has(link.id));
      }
      return false;
    });
    if (conflicts.length > 0 && !options.force) {
      throw new HttpError(
        409,
        `${conflicts.length} row${conflicts.length === 1 ? "" : "s"} touched by change ${change.version} changed since. Undo the later changes first, or pass force to overwrite them.`,
        {
          conflicts: conflicts.map((row) => ({
            change: change.version,
            kind: row.kind,
            id: row.id,
            name: row.name,
          })),
        },
      );
    }
    for (const row of conflicts) {
      result.overwritten.push({
        change: change.version,
        kind: row.kind,
        id: row.id,
        name: row.name,
      });
    }

    const created = (kind: RowKind) =>
      rows.filter((row) => row.kind === kind && row.before === null);
    const existed = (kind: RowKind) =>
      rows.filter((row) => row.kind === kind && row.before !== null);

    for (const row of created("link")) {
      const link = row.after ? (JSON.parse(row.after) as Before) : null;
      if (deleteRow(sql, "record_links", row.id)) result.removed.links += 1;
      if (link) {
        touched.add(String(link.sourceId));
        touched.add(String(link.targetId));
      }
    }
    for (const row of created("view")) {
      if (deleteRow(sql, "views", row.id)) result.removed.views += 1;
    }
    for (const row of created("record")) {
      for (const link of sql
        .exec<{ source_id: string; target_id: string }>(
          "select source_id, target_id from record_links where source_id = ? or target_id = ?",
          row.id,
          row.id,
        )
        .toArray()) {
        touched.add(link.source_id);
        touched.add(link.target_id);
      }
      if (deleteRow(sql, "records", row.id)) result.removed.records += 1;
      removedRecords.add(row.id);
      restoredRecords.delete(row.id);
    }

    for (const row of existed("record")) {
      const before = JSON.parse(row.before as string) as Before;
      sql.exec(
        `insert into records (id, entity, data, created_at, updated_at)
         values (?, ?, ?, ?, ?)
         on conflict (id) do update set
           entity = excluded.entity,
           data = excluded.data,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at`,
        row.id,
        before.entity,
        JSON.stringify(before.data ?? {}),
        before.createdAt,
        before.updatedAt,
      );
      result.restored.records += 1;
      touched.add(row.id);
      restoredRecords.add(row.id);
      removedRecords.delete(row.id);
    }

    for (const row of existed("link")) {
      const before = JSON.parse(row.before as string) as Before;
      const sourceId = String(before.sourceId);
      const targetId = String(before.targetId);
      const spec = schema.links.find((link) => link.name === before.link);
      const entityOf = (id: string) =>
        sql
          .exec<{ entity: string }>(
            "select entity from records where id = ?",
            id,
          )
          .toArray()[0]?.entity;
      const sourceEntity = entityOf(sourceId);
      const targetEntity = entityOf(targetId);
      let reason: string | undefined;
      if (!spec)
        reason = `The ${String(before.link)} relationship no longer exists.`;
      else if (!sourceEntity || !targetEntity)
        reason = "A record it linked no longer exists.";
      else if (
        spec.forward.entity !== sourceEntity ||
        spec.reverse.entity !== targetEntity
      )
        reason = `The ${spec.name} relationship no longer joins these records.`;
      if (reason) {
        result.skipped.push({ kind: "link", id: row.id, reason });
        continue;
      }
      const exists = sql
        .exec("select 1 as found from record_links where id = ?", row.id)
        .toArray().length;
      if (!exists) {
        sql.exec(
          "insert into record_links (id, link, source_id, target_id, created_at) values (?, ?, ?, ?, ?)",
          row.id,
          before.link,
          sourceId,
          targetId,
          before.createdAt,
        );
      }
      result.restored.links += 1;
      touched.add(sourceId);
      touched.add(targetId);
      restoredLinks.push({ id: row.id, link: String(before.link), sourceId });
    }

    for (const row of existed("view")) {
      const before = JSON.parse(row.before as string) as Before;
      const clash = sql
        .exec<{ id: string }>(
          "select id from views where slug = ? and id != ?",
          before.slug,
          row.id,
        )
        .toArray()[0];
      if (clash) {
        throw new HttpError(
          409,
          `Can't restore the view "${String(before.slug)}": another view now has that name.`,
        );
      }
      sql.exec(
        `insert into views (id, slug, name, description, query, parameters, created_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (id) do update set
           slug = excluded.slug,
           name = excluded.name,
           description = excluded.description,
           query = excluded.query,
           parameters = excluded.parameters,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at`,
        row.id,
        before.slug,
        before.name,
        before.description ?? null,
        JSON.stringify(before.query),
        before.parameters == null ? null : JSON.stringify(before.parameters),
        before.createdAt,
        before.updatedAt,
      );
      result.restored.views += 1;
    }

    sql.exec(
      "update changes set undone_by = ? where version = ?",
      options.undoVersion,
      change.version,
    );
    // Undoing an undo redoes what it undid.
    if (change.kind === "undo" && change.undoes) {
      for (const version of JSON.parse(change.undoes) as number[]) {
        sql.exec(
          "update changes set undone_by = null where version = ?",
          version,
        );
      }
    }
  }

  // What came back must fit the schema as it is now.
  for (const id of restoredRecords) {
    const row = sql
      .exec<{ entity: string; data: string }>(
        "select entity, data from records where id = ?",
        id,
      )
      .toArray()[0];
    if (!row) continue;
    const entity = schema.entities.find((spec) => spec.name === row.entity);
    if (!entity) {
      throw new HttpError(
        409,
        `Can't restore ${row.entity} record ${id}: the ${row.entity} entity no longer exists.`,
      );
    }
    try {
      validatePayload(entity, JSON.parse(row.data), false);
    } catch (error) {
      throw new HttpError(
        409,
        `Can't restore ${row.entity} record ${id}: ${error instanceof Error ? error.message : String(error)} The schema has changed since.`,
      );
    }
  }
  for (const link of restoredLinks) {
    const spec = schema.links.find((candidate) => candidate.name === link.link);
    if (!spec) continue;
    const row = sql
      .exec<{ target_id: string }>(
        "select target_id from record_links where id = ?",
        link.id,
      )
      .one();
    const count = (column: "source_id" | "target_id", id: string) =>
      sql
        .exec<{ n: number }>(
          `select count(*) as n from record_links where link = ? and ${column} = ?`,
          link.link,
          id,
        )
        .one().n;
    if (spec.forward.has === "one" && count("source_id", link.sourceId) > 1) {
      throw new HttpError(
        409,
        `Can't restore: ${spec.forward.entity} ${link.sourceId} is now linked through ${spec.forward.label} to another record, and it takes only one.`,
      );
    }
    if (spec.reverse.has === "one" && count("target_id", row.target_id) > 1) {
      throw new HttpError(
        409,
        `Can't restore: ${spec.reverse.entity} ${row.target_id} is now linked through ${spec.reverse.label} to another record, and it takes only one.`,
      );
    }
  }
  try {
    await checkConstraints(
      schema,
      sqliteRecordStore(sql),
      touched,
      removedRecords,
    );
  } catch (error) {
    if (error instanceof HttpError) {
      throw new HttpError(409, `Can't undo: ${error.message}`, error.details);
    }
    throw error;
  }
  return result;
}
