import { HttpError } from "@/lib/errors";
import type { WorkspaceSnapshot } from "./workspace/workspace";

/**
 * Nightly off-site copies in R2, on top of the 30 days of point-in-time
 * recovery that D1 (Time Travel) and every Workspace (its SQLite PITR)
 * already have:
 *
 *   <day>/workspaces/<userId>.json   each workspace, as importSnapshot takes it
 *   <day>/control.json               the D1 tables (hashes only, no codes)
 *
 * Days older than RETENTION_DAYS are deleted by the same run.
 */

const RETENTION_DAYS = 90;
const CONTROL_TABLES = [
  "users",
  "sessions",
  "api_keys",
  "oauth_clients",
  "oauth_grants",
  "oauth_access_tokens",
  "oauth_refresh_tokens",
];

function bucket(env: Env): R2Bucket {
  if (!env.BACKUPS) throw new HttpError(501, "No backup bucket is bound.");
  return env.BACKUPS;
}

export async function runBackup(env: Env, now = new Date()) {
  const store = bucket(env);
  const day = now.toISOString().slice(0, 10);
  const takenAt = now.toISOString();
  const { results: users } = await env.DB.prepare(
    "select id, email from users",
  ).all<{ id: string; email: string }>();
  const failed: string[] = [];
  let records = 0;
  for (const user of users) {
    try {
      // RPC can't type the JSON-ish snapshot; it is exactly what it says.
      const snapshot = (await env.WORKSPACE.getByName(
        user.id,
      ).exportSnapshot()) as unknown as WorkspaceSnapshot;
      records += snapshot.records.length;
      await store.put(
        `${day}/workspaces/${user.id}.json`,
        JSON.stringify({ takenAt, userId: user.id, ...snapshot }),
        {
          httpMetadata: { contentType: "application/json" },
          customMetadata: { takenAt },
        },
      );
    } catch (error) {
      console.error(`[backup] workspace ${user.id} failed`, error);
      failed.push(user.id);
    }
  }
  const control: Record<string, unknown[]> = {};
  for (const table of CONTROL_TABLES) {
    control[table] = (
      await env.DB.prepare(`select * from ${table}`).all()
    ).results;
  }
  await store.put(
    `${day}/control.json`,
    JSON.stringify({ takenAt, ...control }),
    { httpMetadata: { contentType: "application/json" } },
  );
  const pruned = await pruneBackups(store, now);
  return {
    day,
    workspaces: users.length - failed.length,
    records,
    failed,
    pruned,
  };
}

/** The days that have backups, newest first. */
export async function listBackupDays(env: Env): Promise<string[]> {
  const days = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await bucket(env).list({ delimiter: "/", cursor });
    for (const prefix of page.delimitedPrefixes) days.add(prefix.slice(0, -1));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return [...days].sort().reverse();
}

async function pruneBackups(store: R2Bucket, now: Date) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  let deleted = 0;
  let cursor: string | undefined;
  do {
    const page = await store.list({ cursor, limit: 1000 });
    const old = page.objects
      .map((object) => object.key)
      .filter((key) => key.slice(0, 10) < cutoff);
    if (old.length) {
      await store.delete(old);
      deleted += old.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return deleted;
}

/** A workspace as it was in the backup of `day`. */
export async function readWorkspaceBackup(
  env: Env,
  day: string,
  userId: string,
): Promise<WorkspaceSnapshot> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new HttpError(400, "day must look like 2026-11-29.");
  }
  const object = await bucket(env).get(`${day}/workspaces/${userId}.json`);
  if (!object) throw new HttpError(404, `No backup of ${userId} on ${day}.`);
  return object.json<WorkspaceSnapshot>();
}
