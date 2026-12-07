import {
  apiKeyHint,
  formatApiKey,
  isSuperpaperApiKey,
} from "@/lib/api-keys/core";
import { HttpError } from "@/lib/errors";
import { hashToken, randomToken } from "@/lib/security/crypto";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApiKeySummary = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
};

type ApiKeyRow = { id: string; name: string; hint: string; created_at: number };

export function apiKeyHash(env: Env, key: string): string {
  // Pre-rename domain separator; changing it would invalidate every stored key.
  return hashToken(`projectpaper-api-key:${key}`, env.OAUTH_TOKEN_PEPPER);
}

function summary(row: ApiKeyRow): ApiKeySummary {
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function normalizeName(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Name is required.");
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new HttpError(400, "Name is required.");
  if (name.length > 80)
    throw new HttpError(400, "Name must be 80 characters or fewer.");
  return name;
}

export async function createApiKey(
  env: Env,
  userId: string,
  nameInput: unknown,
) {
  const name = normalizeName(nameInput);
  const key = formatApiKey(randomToken(32));
  const row: ApiKeyRow = {
    id: crypto.randomUUID(),
    name,
    hint: apiKeyHint(key),
    created_at: Date.now(),
  };
  await env.DB.prepare(
    "insert into api_keys (id, user_id, name, key_hash, hint, created_at) values (?, ?, ?, ?, ?, ?)",
  )
    .bind(row.id, userId, name, apiKeyHash(env, key), row.hint, row.created_at)
    .run();
  return { key, apiKey: summary(row) };
}

export async function listApiKeys(env: Env, userId: string) {
  const { results } = await env.DB.prepare(
    `select id, name, hint, created_at from api_keys
     where user_id = ? and revoked_at is null
     order by created_at desc`,
  )
    .bind(userId)
    .all<ApiKeyRow>();
  return results.map(summary);
}

export async function revokeApiKey(env: Env, userId: string, apiKeyId: string) {
  // Ids come from the URL; anything that is not a uuid cannot match a key.
  if (!UUID_PATTERN.test(apiKeyId))
    throw new HttpError(404, "API key not found.");
  const result = await env.DB.prepare(
    `update api_keys set revoked_at = ?
     where id = ? and user_id = ? and revoked_at is null`,
  )
    .bind(Date.now(), apiKeyId, userId)
    .run();
  if (result.meta.changes !== 1) throw new HttpError(404, "API key not found.");
}

export async function verifyApiKey(
  env: Env,
  key: string,
): Promise<{ id: string; userId: string; name: string | null } | undefined> {
  if (!isSuperpaperApiKey(key)) return;
  const row = await env.DB.prepare(
    `select id, user_id as userId, name from api_keys
     where key_hash = ? and revoked_at is null limit 1`,
  )
    .bind(apiKeyHash(env, key))
    .first<{ id: string; userId: string; name: string | null }>();
  return row ?? undefined;
}
