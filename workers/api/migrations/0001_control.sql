-- Superpaper's shared tables on D1: accounts, sign-in, sessions, API keys
-- and OAuth. Each person's workspace (schema, records, links, views, schema
-- plans) lives in their own Workspace Durable Object instead.
--
-- Same shape as db/migrations/0001_init.sql, so rows copy over one to one.
-- Times are milliseconds since the epoch. Tokens, codes and keys are stored
-- only as peppered HMACs. Every user-owned row references users(id) with
-- ON DELETE CASCADE, so deleting the user row removes them all.

create table users (
  id text primary key,
  email text not null unique,
  created_at integer not null
);

create table auth_codes (
  id text primary key,
  email text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at integer not null,
  consumed_at integer,
  created_at integer not null
);
create index auth_codes_email_idx on auth_codes (email, created_at desc);

create table sessions (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  token_hash text not null unique,
  expires_at integer not null,
  last_used_at integer not null,
  created_at integer not null
);
create index sessions_user_idx on sessions (user_id);

create table api_keys (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  name text not null,
  key_hash text not null unique,
  hint text not null,
  created_at integer not null,
  revoked_at integer
);
create index api_keys_user_idx on api_keys (user_id);

create table oauth_clients (
  id text primary key,
  client_id text not null unique,
  client_name text,
  redirect_uris text not null,
  created_at integer not null
);

create table oauth_codes (
  id text primary key,
  code_hash text not null unique,
  user_id text not null references users (id) on delete cascade,
  client_id text not null,
  redirect_uri text not null,
  scopes text not null,
  code_challenge text not null,
  resource text not null,
  expires_at integer not null,
  consumed_at integer,
  created_at integer not null
);
create index oauth_codes_user_idx on oauth_codes (user_id);

create table oauth_grants (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  client_id text not null,
  scopes text not null,
  resource text not null,
  created_at integer not null,
  revoked_at integer
);
create index oauth_grants_user_idx on oauth_grants (user_id);

create table oauth_access_tokens (
  id text primary key,
  token_hash text not null unique,
  user_id text not null references users (id) on delete cascade,
  client_id text not null,
  scopes text not null,
  resource text not null,
  expires_at integer not null,
  revoked_at integer,
  created_at integer not null
);
create index oauth_access_tokens_user_idx on oauth_access_tokens (user_id);

create table oauth_refresh_tokens (
  id text primary key,
  token_hash text not null unique,
  family_id text not null,
  user_id text not null references users (id) on delete cascade,
  client_id text not null,
  scopes text not null,
  resource text not null,
  expires_at integer not null,
  rotated_at integer,
  revoked_at integer,
  created_at integer not null
);
create index oauth_refresh_tokens_user_idx on oauth_refresh_tokens (user_id);
create index oauth_refresh_tokens_family_idx on oauth_refresh_tokens (family_id);
