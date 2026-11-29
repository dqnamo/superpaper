-- The only shared table the spike needs. Same shape and hashing as
-- api_keys in db/migrations/0001_init.sql, so rows can be copied over.
create table api_keys (
  id text primary key,
  user_id text not null,
  name text not null,
  key_hash text not null unique,
  hint text not null,
  created_at integer not null,
  revoked_at integer
);
create index api_keys_user_idx on api_keys (user_id);
