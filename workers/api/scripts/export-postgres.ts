#!/usr/bin/env node
// Copies Superpaper from Postgres to Cloudflare, then checks the copy.
//
//   DATABASE_URL=postgres://…  API_URL=https://superpaper-api.…  ADMIN_SECRET=… \
//     node scripts/export-postgres.ts [--skip-control] [--force] [--users <id|email>…]
//
// 1. Shared rows go to D1: users, unexpired sessions (so people stay signed
//    in), API keys, OAuth clients, grants and unexpired tokens. Hashes are
//    copied as they are, so the Worker needs the same OAUTH_TOKEN_PEPPER.
// 2. Each workspace goes to its Durable Object, which reports counts, the
//    schema fingerprint and a digest of every record and link; all must
//    match Postgres.
//
// Read-only against Postgres, and safe to re-run before the switch-over: rows
// are upserted and each workspace is replaced as a whole. A workspace that
// has been written to on Cloudflare since its last import is refused, so a
// late re-run can't overwrite new work (--force replaces it anyway).
import postgres from "postgres";
import { workspaceDigest } from "../src/workspace/digest.ts";

const { DATABASE_URL, API_URL, ADMIN_SECRET } = process.env;
if (!DATABASE_URL || !API_URL || !ADMIN_SECRET) {
  console.error("Set DATABASE_URL, API_URL and ADMIN_SECRET.");
  process.exit(1);
}
const args = process.argv.slice(2);
const skipControl = args.includes("--skip-control");
const force = args.includes("--force");
const usersIndex = args.indexOf("--users");
const onlyUsers = usersIndex >= 0 ? args.slice(usersIndex + 1) : [];

const sql = postgres(DATABASE_URL, {
  max: 2,
  onnotice: () => {},
  prepare: false,
});
const ms = (value: Date | null) => (value ? value.getTime() : null);
const json = (value: unknown) => JSON.stringify(value);

async function post(path: string, body: unknown) {
  const response = await fetch(new URL(path, API_URL), {
    method: "POST",
    headers: {
      authorization: `Bearer ${ADMIN_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok) {
    throw new Error(`${path} ${response.status}: ${JSON.stringify(result)}`);
  }
  return result;
}

async function userIds(): Promise<string[]> {
  if (!onlyUsers.length) {
    return (await sql`select id from users order by created_at`).map(
      (row) => row.id,
    );
  }
  const ids: string[] = [];
  for (const target of onlyUsers) {
    const [row] = target.includes("@")
      ? await sql`select id from users where email = ${target.toLowerCase()}`
      : await sql`select id from users where id = ${target}`;
    if (!row) throw new Error(`No user ${target}.`);
    ids.push(row.id);
  }
  return ids;
}

/** Shared rows, in D1's column names and millisecond times. */
async function exportControl(ids: string[]) {
  const now = new Date();
  const [users, sessions, apiKeys, grants, accessTokens, refreshTokens] =
    await Promise.all([
      sql`select id, email, created_at from users where id = any(${ids})`,
      sql`select id, user_id, token_hash, expires_at, last_used_at, created_at
        from sessions where user_id = any(${ids}) and expires_at > ${now}`,
      sql`select id, user_id, name, key_hash, hint, created_at, revoked_at
        from api_keys where user_id = any(${ids})`,
      sql`select id, user_id, client_id, scopes, resource, created_at, revoked_at
        from oauth_grants where user_id = any(${ids})`,
      sql`select id, token_hash, user_id, client_id, scopes, resource,
          expires_at, revoked_at, created_at
        from oauth_access_tokens
        where user_id = any(${ids}) and expires_at > ${now}`,
      sql`select id, token_hash, family_id, user_id, client_id, scopes, resource,
          expires_at, rotated_at, revoked_at, created_at
        from oauth_refresh_tokens
        where user_id = any(${ids}) and expires_at > ${now}`,
    ]);
  const clients = await sql`
    select id, client_id, client_name, redirect_uris, created_at
    from oauth_clients`;
  return {
    users: users.map((row) => ({
      id: row.id,
      email: row.email,
      created_at: ms(row.created_at),
    })),
    sessions: sessions.map((row) => ({
      ...row,
      expires_at: ms(row.expires_at),
      last_used_at: ms(row.last_used_at),
      created_at: ms(row.created_at),
    })),
    api_keys: apiKeys.map((row) => ({
      ...row,
      created_at: ms(row.created_at),
      revoked_at: ms(row.revoked_at),
    })),
    oauth_clients: clients.map((row) => ({
      ...row,
      redirect_uris: json(row.redirect_uris),
      created_at: ms(row.created_at),
    })),
    oauth_grants: grants.map((row) => ({
      ...row,
      scopes: json(row.scopes),
      created_at: ms(row.created_at),
      revoked_at: ms(row.revoked_at),
    })),
    oauth_access_tokens: accessTokens.map((row) => ({
      ...row,
      scopes: json(row.scopes),
      expires_at: ms(row.expires_at),
      revoked_at: ms(row.revoked_at),
      created_at: ms(row.created_at),
    })),
    oauth_refresh_tokens: refreshTokens.map((row) => ({
      ...row,
      scopes: json(row.scopes),
      expires_at: ms(row.expires_at),
      rotated_at: ms(row.rotated_at),
      revoked_at: ms(row.revoked_at),
      created_at: ms(row.created_at),
    })),
  };
}

const CONTROL_CHUNK = 500;

async function importControl(rows: Awaited<ReturnType<typeof exportControl>>) {
  for (const [table, list] of Object.entries(rows)) {
    for (let start = 0; start < list.length; start += CONTROL_CHUNK) {
      await post("/admin/import/control", {
        [table]: list.slice(start, start + CONTROL_CHUNK),
      });
    }
  }
  // An empty import just reports what D1 holds.
  const { counts } = (await post("/admin/import/control", {
    users: [],
    sessions: [],
    api_keys: [],
    oauth_clients: [],
    oauth_grants: [],
    oauth_access_tokens: [],
    oauth_refresh_tokens: [],
  })) as { counts: Record<string, number> };
  const problems = Object.entries(rows)
    .filter(([table, list]) => (counts[table] ?? 0) < list.length)
    .map(
      ([table, list]) =>
        `${table}: postgres ${list.length}, d1 ${counts[table]}`,
    );
  return {
    exported: Object.fromEntries(
      Object.entries(rows).map(([table, list]) => [table, list.length]),
    ),
    d1: counts,
    problems,
  };
}

async function exportWorkspace(userId: string) {
  const [schemaRow] = await sql`
    select spec, fingerprint from user_schemas where user_id = ${userId}`;
  if (!schemaRow) return { userId, skipped: "no workspace" };
  const [records, links, views] = await Promise.all([
    sql`select id, entity, data, created_at, updated_at
        from records where user_id = ${userId}`,
    sql`select id, link, source_id, target_id, created_at
        from record_links where user_id = ${userId}`,
    sql`select id, slug, name, description, query, parameters, created_at, updated_at
        from views where user_id = ${userId}`,
  ]);
  const snapshot = {
    schema: schemaRow.spec,
    records: records.map((row) => ({
      id: row.id,
      entity: row.entity,
      data: row.data ?? {},
      createdAt: ms(row.created_at),
      updatedAt: ms(row.updated_at),
    })),
    links: links.map((row) => ({
      id: row.id,
      link: row.link,
      sourceId: row.source_id,
      targetId: row.target_id,
      createdAt: ms(row.created_at),
    })),
    views: views.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      query: row.query,
      parameters: row.parameters,
      createdAt: ms(row.created_at),
      updatedAt: ms(row.updated_at),
    })),
  };
  const copy = await post("/admin/import/workspace", {
    userId,
    snapshot,
    force,
  });
  const expected = {
    records: snapshot.records.length,
    links: snapshot.links.length,
    views: snapshot.views.length,
    fingerprint: schemaRow.fingerprint,
    digest: await workspaceDigest(snapshot.records, snapshot.links),
  };
  const mismatches = Object.entries(expected)
    .filter(([key, value]) => copy[key] !== value)
    .map(([key, value]) => `${key}: postgres ${value}, worker ${copy[key]}`);
  return { userId, ...expected, bytes: copy.bytes, mismatches };
}

let failed = false;
try {
  const ids = await userIds();
  if (!skipControl) {
    const control = await importControl(await exportControl(ids));
    console.log(JSON.stringify({ control }));
    if (control.problems.length) failed = true;
  }
  for (const userId of ids) {
    const result = await exportWorkspace(userId);
    if ("mismatches" in result && result.mismatches?.length) failed = true;
    console.log(JSON.stringify(result));
  }
} finally {
  await sql.end();
}
console.log(failed ? "FAILED: see mismatches above." : "OK: the copy matches.");
process.exit(failed ? 1 : 0);
