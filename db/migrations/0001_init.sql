-- Superpaper on Postgres.
--
-- Accounts, sign-in, OAuth and API keys are server-only tables. The four
-- workspace tables (user_schemas, records, record_links, views) are published
-- to Zero and synced to the browser, always filtered by user_id in the
-- server-side query definitions (lib/zero/queries.ts).
--
-- Every user-owned row references users(id) ON DELETE CASCADE, so deleting an
-- account is a single DELETE.

create table users (
  id uuid primary key,
  email text not null unique,
  created_at timestamptz not null default now()
);

-- One-time email sign-in codes. Only a peppered hash of the code is stored.
create table auth_codes (
  id uuid primary key,
  email text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index auth_codes_email_idx on auth_codes (email, created_at desc);

-- Browser sessions. The bearer token is only stored as a peppered hash.
create table sessions (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index sessions_user_idx on sessions (user_id);

-- ---------------------------------------------------------------------------
-- Workspace (synced through Zero)
-- ---------------------------------------------------------------------------

-- Each person's schema as a SchemaSpec document (lib/schema/spec.ts).
create table user_schemas (
  user_id uuid primary key references users (id) on delete cascade,
  spec jsonb not null,
  fingerprint text not null,
  updated_at timestamptz not null default now()
);

-- Every record of every user-defined entity. Field values live in `data`,
-- keyed by field name. Dates are stored as ISO-8601 strings.
create table records (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  entity text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index records_user_entity_idx on records (user_id, entity, created_at desc);

-- A link between two records. `link` is the LinkSpec name; source is always
-- the forward side and target the reverse side. The id is derived from
-- (link, source, target) so the browser's optimistic row and the server's row
-- are the same row.
create table record_links (
  id text primary key,
  user_id uuid not null references users (id) on delete cascade,
  link text not null,
  source_id uuid not null references records (id) on delete cascade,
  target_id uuid not null references records (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (link, source_id, target_id)
);
create index record_links_user_idx on record_links (user_id, link);
create index record_links_source_idx on record_links (source_id);
create index record_links_target_idx on record_links (target_id);

-- Saved views: named, parameterized SuperQL queries.
create table views (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  slug text not null,
  name text not null,
  description text,
  query jsonb not null,
  parameters jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);

-- ---------------------------------------------------------------------------
-- Server-only
-- ---------------------------------------------------------------------------

create table schema_plans (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  base_fingerprint text not null,
  proposed_schema jsonb not null,
  renames jsonb not null,
  steps jsonb not null,
  destructive boolean not null,
  expires_at timestamptz not null,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);
create index schema_plans_user_idx on schema_plans (user_id);

create table api_keys (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  key_hash text not null unique,
  hint text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index api_keys_user_idx on api_keys (user_id);

create table oauth_clients (
  id uuid primary key,
  client_id text not null unique,
  client_name text,
  redirect_uris jsonb not null,
  created_at timestamptz not null default now()
);

create table oauth_codes (
  id uuid primary key,
  code_hash text not null unique,
  user_id uuid not null references users (id) on delete cascade,
  client_id text not null,
  redirect_uri text not null,
  scopes jsonb not null,
  code_challenge text not null,
  resource text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index oauth_codes_user_idx on oauth_codes (user_id);

create table oauth_grants (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  client_id text not null,
  scopes jsonb not null,
  resource text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index oauth_grants_user_idx on oauth_grants (user_id);

create table oauth_access_tokens (
  id uuid primary key,
  token_hash text not null unique,
  user_id uuid not null references users (id) on delete cascade,
  client_id text not null,
  scopes jsonb not null,
  resource text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index oauth_access_tokens_user_idx on oauth_access_tokens (user_id);

create table oauth_refresh_tokens (
  id uuid primary key,
  token_hash text not null unique,
  family_id text not null,
  user_id uuid not null references users (id) on delete cascade,
  client_id text not null,
  scopes jsonb not null,
  resource text not null,
  expires_at timestamptz not null,
  rotated_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index oauth_refresh_tokens_user_idx on oauth_refresh_tokens (user_id);
create index oauth_refresh_tokens_family_idx on oauth_refresh_tokens (family_id);

-- Only the workspace tables are replicated to zero-cache. Set
-- ZERO_APP_PUBLICATIONS=zero_data so token hashes never leave Postgres.
create publication zero_data for table user_schemas, records, record_links, views;
