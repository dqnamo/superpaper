import { HttpError } from "@/lib/errors";

/**
 * Copies shared rows exported from Postgres (scripts/export-postgres.ts)
 * into D1. Rows arrive with D1's column names and millisecond times, are
 * upserted by primary key, and are counted back, so re-running is safe.
 * Sign-in codes are short-lived and not copied.
 */
const TABLES = {
  users: ["id", "email", "created_at"],
  sessions: [
    "id",
    "user_id",
    "token_hash",
    "expires_at",
    "last_used_at",
    "created_at",
  ],
  api_keys: [
    "id",
    "user_id",
    "name",
    "key_hash",
    "hint",
    "created_at",
    "revoked_at",
  ],
  oauth_clients: [
    "id",
    "client_id",
    "client_name",
    "redirect_uris",
    "created_at",
  ],
  oauth_grants: [
    "id",
    "user_id",
    "client_id",
    "scopes",
    "resource",
    "created_at",
    "revoked_at",
    "redirect_uri",
  ],
  oauth_access_tokens: [
    "id",
    "token_hash",
    "user_id",
    "client_id",
    "scopes",
    "resource",
    "expires_at",
    "revoked_at",
    "created_at",
  ],
  oauth_refresh_tokens: [
    "id",
    "token_hash",
    "family_id",
    "user_id",
    "client_id",
    "scopes",
    "resource",
    "expires_at",
    "rotated_at",
    "revoked_at",
    "created_at",
  ],
} as const;

type Table = keyof typeof TABLES;

/** Parents first, so foreign keys hold. */
const ORDER: Table[] = [
  "users",
  "sessions",
  "api_keys",
  "oauth_clients",
  "oauth_grants",
  "oauth_access_tokens",
  "oauth_refresh_tokens",
];

const BATCH = 50;

export async function importControl(env: Env, body: Record<string, unknown>) {
  const counts: Record<string, number> = {};
  for (const table of ORDER) {
    const rows = body[table];
    if (rows === undefined) continue;
    if (!Array.isArray(rows))
      throw new HttpError(400, `${table} must be a list.`);
    const columns = TABLES[table];
    // An upsert, not INSERT OR REPLACE: replacing a user row would delete it
    // first and cascade to its sessions and keys.
    const statement = env.DB.prepare(
      `insert into ${table} (${columns.join(", ")})
       values (${columns.map(() => "?").join(", ")})
       on conflict (id) do update set ${columns
         .filter((column) => column !== "id")
         .map((column) => `${column} = excluded.${column}`)
         .join(", ")}`,
    );
    for (let start = 0; start < rows.length; start += BATCH) {
      await env.DB.batch(
        rows
          .slice(start, start + BATCH)
          .map((row: Record<string, unknown>) =>
            statement.bind(...columns.map((column) => row[column] ?? null)),
          ),
      );
    }
    const total = await env.DB.prepare(
      `select count(*) as n from ${table}`,
    ).first<{ n: number }>();
    counts[table] = total?.n ?? 0;
  }
  return { counts };
}
