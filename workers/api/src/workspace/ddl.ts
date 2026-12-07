/**
 * The tables inside one person's Workspace Durable Object.
 *
 * They mirror the Postgres workspace tables without `user_id`: the whole
 * database belongs to one person. For sync, every row has the workspace
 * `version` at which it last changed, and deleted rows leave a tombstone.
 * Triggers keep both up to date, so every write path, including foreign-key
 * cascades and schema migrations, is picked up without extra bookkeeping.
 * Writers only have to bump `sync_meta.version` first (Workspace.write).
 *
 * This runs in every object's constructor, so it must stay idempotent. To
 * change an existing table, add a step that checks for the change first
 * (e.g. `pragma_table_info`) rather than editing a `create table` here,
 * which existing objects would never see.
 */
/**
 * Each kind of row as JSON, for the change history. The triggers and
 * undo's "has it changed since?" check build it the same way, so equal rows
 * give equal text. `$` stands for the row (`old`, `new` or a table alias).
 */
export const RECORD_JSON =
  "json_object('entity', $.entity, 'data', json($.data), 'createdAt', $.created_at, 'updatedAt', $.updated_at)";
export const LINK_JSON =
  "json_object('link', $.link, 'sourceId', $.source_id, 'targetId', $.target_id, 'createdAt', $.created_at)";
export const VIEW_JSON =
  "json_object('slug', $.slug, 'name', $.name, 'description', $.description, 'query', json($.query), 'parameters', json($.parameters), 'createdAt', $.created_at, 'updatedAt', $.updated_at)";

export const rowJson = (template: string, row: string) =>
  template.replaceAll("$", row);

export const WORKSPACE_DDL = `
  create table if not exists sync_meta (
    id integer primary key check (id = 1),
    version integer not null,
    -- Browsers with an older copy than this get a full snapshot.
    reset_version integer not null,
    -- The version right after the last import from Postgres, if any. A
    -- workspace written to since then is not overwritten without force.
    imported_version integer
  );
  insert or ignore into sync_meta (id, version, reset_version) values (1, 0, 0);

  create table if not exists tombstones (
    kind text not null,
    id text not null,
    version integer not null,
    primary key (kind, id)
  );
  create index if not exists tombstones_version_idx on tombstones (version);

  -- The last mutation processed for each browser client.
  create table if not exists sync_clients (
    client_id text primary key,
    last_mutation_id integer not null,
    updated_at integer not null
  );

  create table if not exists workspace_schema (
    id integer primary key check (id = 1),
    spec text not null,
    fingerprint text not null,
    updated_at integer not null,
    version integer not null default 0
  );

  create table if not exists records (
    id text primary key,
    entity text not null,
    data text not null default '{}',
    created_at integer not null,
    updated_at integer not null,
    version integer not null default 0
  );
  create index if not exists records_entity_idx
    on records (entity, created_at desc);
  create index if not exists records_version_idx on records (version);

  create table if not exists record_links (
    id text primary key,
    link text not null,
    source_id text not null references records (id) on delete cascade,
    target_id text not null references records (id) on delete cascade,
    created_at integer not null,
    version integer not null default 0,
    unique (link, source_id, target_id)
  );
  create index if not exists record_links_source_idx
    on record_links (link, source_id);
  create index if not exists record_links_target_idx
    on record_links (link, target_id);
  create index if not exists record_links_version_idx
    on record_links (version);

  create table if not exists views (
    id text primary key,
    slug text not null unique,
    name text not null,
    description text,
    query text not null,
    parameters text,
    created_at integer not null,
    updated_at integer not null,
    version integer not null default 0
  );
  create index if not exists views_version_idx on views (version);

  create table if not exists schema_plans (
    id text primary key,
    base_fingerprint text not null,
    proposed_schema text not null,
    renames text not null,
    steps text not null,
    destructive integer not null,
    expires_at integer not null,
    applied_at integer,
    created_at integer not null
  );

  create trigger if not exists workspace_schema_stamp_insert
  after insert on workspace_schema begin
    update workspace_schema set version = (select version from sync_meta)
    where id = new.id;
  end;
  create trigger if not exists workspace_schema_stamp_update
  after update of spec on workspace_schema begin
    update workspace_schema set version = (select version from sync_meta)
    where id = new.id;
  end;

  ${stampTriggers("records", "record", "entity, data")}
  ${stampTriggers("record_links", "link", "link, source_id, target_id")}
  ${stampTriggers("views", "view", "slug, name, description, query, parameters, updated_at")}

  -- Change history (./history.ts). Every write is one change, numbered by
  -- its workspace version. The triggers below keep, for each row a change
  -- touched, how it looked before the change (null: it didn't exist) and
  -- after it (null: it was deleted), so any change can be undone later.
  create table if not exists changes (
    version integer primary key,
    at integer not null,
    actor_id text not null,
    actor text not null,
    via text not null,
    kind text not null,
    undoes text,
    undone_by integer
  );
  create index if not exists changes_at_idx on changes (at);
  create index if not exists changes_actor_idx on changes (actor_id, version);

  create table if not exists change_rows (
    version integer not null,
    kind text not null,
    id text not null,
    -- Records: their entity. Links: the link's name. Views: their slug.
    name text not null,
    before text,
    after text,
    primary key (version, kind, id)
  );
  create index if not exists change_rows_row_idx
    on change_rows (kind, id, version);
  create index if not exists change_rows_name_idx
    on change_rows (kind, name, version);

  ${historyTriggers("records", "record", "entity", RECORD_JSON, "entity, data, created_at, updated_at")}
  ${historyTriggers("record_links", "link", "link", LINK_JSON, "link, source_id, target_id, created_at")}
  ${historyTriggers("views", "view", "slug", VIEW_JSON, "slug, name, description, query, parameters, created_at, updated_at")}
`;

function stampTriggers(table: string, kind: string, columns: string) {
  return `
  create trigger if not exists ${table}_stamp_insert
  after insert on ${table} begin
    update ${table} set version = (select version from sync_meta)
    where id = new.id;
    delete from tombstones where kind = '${kind}' and id = new.id;
  end;
  create trigger if not exists ${table}_stamp_update
  after update of ${columns} on ${table} begin
    update ${table} set version = (select version from sync_meta)
    where id = new.id;
  end;
  create trigger if not exists ${table}_tombstone
  after delete on ${table} begin
    insert or replace into tombstones (kind, id, version)
    values ('${kind}', old.id, (select version from sync_meta));
  end;`;
}

/**
 * Records `table`'s rows in `change_rows` as a change touches them. The
 * first touch in a change keeps `before`; every touch updates `after`, so
 * a row changed twice in one write keeps its state from before the write
 * and from after it. (`where not exists` rather than `insert or ignore`: an
 * `or` clause on the statement that fired a trigger overrides the ones in
 * its body.)
 */
function historyTriggers(
  table: string,
  kind: string,
  nameColumn: string,
  json: string,
  columns: string,
) {
  const version = "(select version from sync_meta)";
  const note = (row: "old" | "new", before: string) => `
    insert into change_rows (version, kind, id, name, before, after)
    select ${version}, '${kind}', ${row}.id, ${row}.${nameColumn}, ${before}, null
    where not exists (
      select 1 from change_rows
      where version = ${version} and kind = '${kind}' and id = ${row}.id
    );`;
  const after = (row: "old" | "new", value: string) => `
    update change_rows set after = ${value}
    where version = ${version} and kind = '${kind}' and id = ${row}.id;`;
  return `
  create trigger if not exists ${table}_history_insert
  after insert on ${table} begin
    ${note("new", "null")}
    ${after("new", rowJson(json, "new"))}
  end;
  create trigger if not exists ${table}_history_update
  after update of ${columns} on ${table} begin
    ${note("old", rowJson(json, "old"))}
    ${after("new", rowJson(json, "new"))}
  end;
  create trigger if not exists ${table}_history_delete
  after delete on ${table} begin
    ${note("old", rowJson(json, "old"))}
    ${after("old", "null")}
  end;`;
}
