#!/usr/bin/env node
// Copies workspaces from Postgres into their Workspace Durable Objects, with
// the person's API keys into D1, then checks the copy: row counts, the schema
// fingerprint and a digest of every record and link must match.
//
//   DATABASE_URL=postgres://…  WORKSPACE_URL=https://…  ADMIN_SECRET=… \
//     node scripts/export-workspace.ts <user-id | email>… | --all
//
// Read-only against Postgres. Re-running replaces the copy.
import postgres from "postgres";
import { workspaceDigest } from "../src/digest.ts";

const { DATABASE_URL, WORKSPACE_URL, ADMIN_SECRET } = process.env;
if (!DATABASE_URL || !WORKSPACE_URL || !ADMIN_SECRET) {
  console.error("Set DATABASE_URL, WORKSPACE_URL and ADMIN_SECRET.");
  process.exit(1);
}
const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error("Pass user ids or emails, or --all.");
  process.exit(1);
}

const sql = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });
const ms = (value: Date | null) => (value ? value.getTime() : null);

async function userIds(): Promise<string[]> {
  if (targets.includes("--all")) {
    return (await sql`select user_id from user_schemas order by user_id`).map(
      (row) => row.user_id,
    );
  }
  const ids: string[] = [];
  for (const target of targets) {
    const [row] = target.includes("@")
      ? await sql`select id from users where email = ${target.toLowerCase()}`
      : await sql`select id from users where id = ${target}`;
    if (!row) throw new Error(`No user ${target}.`);
    ids.push(row.id);
  }
  return ids;
}

async function exportOne(userId: string) {
  const [schemaRow] = await sql`
    select spec, fingerprint from user_schemas where user_id = ${userId}`;
  if (!schemaRow) return { userId, skipped: "no workspace" };
  const [records, links, views, apiKeys] = await Promise.all([
    sql`select id, entity, data, created_at, updated_at
        from records where user_id = ${userId}`,
    sql`select id, link, source_id, target_id, created_at
        from record_links where user_id = ${userId}`,
    sql`select id, slug, name, description, query, parameters, created_at, updated_at
        from views where user_id = ${userId}`,
    sql`select id, name, key_hash, hint, created_at, revoked_at
        from api_keys where user_id = ${userId}`,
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

  const response = await fetch(new URL("/admin/import", WORKSPACE_URL), {
    method: "POST",
    headers: {
      authorization: `Bearer ${ADMIN_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      userId,
      snapshot,
      apiKeys: apiKeys.map((row) => ({
        id: row.id,
        name: row.name,
        keyHash: row.key_hash,
        hint: row.hint,
        createdAt: ms(row.created_at),
        revokedAt: ms(row.revoked_at),
      })),
    }),
  });
  const copy = (await response.json()) as Record<string, unknown>;
  if (!response.ok) throw new Error(`${userId}: ${JSON.stringify(copy)}`);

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
  for (const userId of await userIds()) {
    const result = await exportOne(userId);
    if ("mismatches" in result && result.mismatches.length) failed = true;
    console.log(JSON.stringify(result));
  }
} finally {
  await sql.end();
}
process.exit(failed ? 1 : 0);
