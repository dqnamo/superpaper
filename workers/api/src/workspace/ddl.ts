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
