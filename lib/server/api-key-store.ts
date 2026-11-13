import "server-only";
import { randomUUID } from "node:crypto";
import {
  apiKeyHint,
  formatApiKey,
  isSuperpaperApiKey,
} from "@/lib/api-keys/core";
import { hashToken, randomToken } from "@/lib/security/crypto";
import { HttpError } from "./control";
import { sql } from "./db";
import { getServerEnv } from "./env";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ApiKeyRecord = {
  id: string;
  name: string;
  hint: string;
  createdAt: Date;
};

export type ApiKeySummary = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
};

function apiKeyHash(key: string): string {
  return hashToken(
    // Pre-rename domain separator; changing it would invalidate every stored key.
    `projectpaper-api-key:${key}`,
    getServerEnv().OAUTH_TOKEN_PEPPER,
  );
}

function summary(record: ApiKeyRecord): ApiKeySummary {
  return {
    id: record.id,
    name: record.name,
    hint: record.hint,
    createdAt: new Date(record.createdAt).toISOString(),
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

export async function createApiKey(userId: string, nameInput: unknown) {
  const name = normalizeName(nameInput);
  const key = formatApiKey(randomToken(32));
  const [record] = await sql()<ApiKeyRecord[]>`
    insert into api_keys (id, user_id, name, key_hash, hint)
    values (
      ${randomUUID()},
      ${userId},
      ${name},
      ${apiKeyHash(key)},
      ${apiKeyHint(key)}
    )
    returning id, name, hint, created_at as "createdAt"
  `;
  return { key, apiKey: summary(record) };
}

export async function listApiKeys(userId: string): Promise<ApiKeySummary[]> {
  const records = await sql()<ApiKeyRecord[]>`
    select id, name, hint, created_at as "createdAt"
    from api_keys
    where user_id = ${userId} and revoked_at is null
    order by created_at desc
  `;
  return records.map(summary);
}

export async function revokeApiKey(userId: string, apiKeyId: string) {
  // Ids come from the URL; anything that is not a uuid cannot match a key.
  if (!UUID_PATTERN.test(apiKeyId))
    throw new HttpError(404, "API key not found.");
  const revoked = await sql()`
    update api_keys set revoked_at = now()
    where id = ${apiKeyId} and user_id = ${userId} and revoked_at is null
    returning id
  `;
  if (!revoked.length) throw new HttpError(404, "API key not found.");
}

export async function verifyApiKey(
  key: string,
): Promise<{ id: string; userId: string } | undefined> {
  if (!isSuperpaperApiKey(key)) return;
  const [record] = await sql()<{ id: string; userId: string }[]>`
    select id, user_id as "userId"
    from api_keys
    where key_hash = ${apiKeyHash(key)} and revoked_at is null
    limit 1
  `;
  if (!record) return;
  return { id: record.id, userId: record.userId };
}
