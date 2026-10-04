import "server-only";
import { id } from "@superlayer/admin";
import {
  apiKeyHint,
  formatApiKey,
  isSuperpaperApiKey,
} from "@/lib/api-keys/core";
import { hashToken, randomToken } from "@/lib/security/crypto";
import { controlDb, HttpError } from "./control";
import { getServerEnv } from "./env";

type ApiKeyRecord = {
  id: string;
  userId: string;
  name: string;
  keyHash: string;
  hint: string;
  createdAt: Date;
  revokedAt?: Date;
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
  const db = controlDb();
  const record: ApiKeyRecord = {
    id: id(),
    userId,
    name,
    keyHash: apiKeyHash(key),
    hint: apiKeyHint(key),
    createdAt: new Date(),
  };
  await db.transact(
    db.tx.apiKeys[record.id].update({
      userId: record.userId,
      name: record.name,
      keyHash: record.keyHash,
      hint: record.hint,
      createdAt: record.createdAt,
    }),
  );
  return { key, apiKey: summary(record) };
}

export async function listApiKeys(userId: string): Promise<ApiKeySummary[]> {
  const result = await controlDb().query({
    apiKeys: { $: { where: { userId } } },
  });
  return (result.apiKeys as ApiKeyRecord[])
    .filter((record) => !record.revokedAt)
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() -
        new Date(left.createdAt).getTime(),
    )
    .map(summary);
}

export async function revokeApiKey(userId: string, apiKeyId: string) {
  const db = controlDb();
  const result = await db.query({
    apiKeys: { $: { where: { userId } } },
  });
  const record = (result.apiKeys as ApiKeyRecord[]).find(
    (candidate) => candidate.id === apiKeyId && !candidate.revokedAt,
  );
  if (!record) throw new HttpError(404, "API key not found.");
  await db.transact(db.tx.apiKeys[record.id].update({ revokedAt: new Date() }));
}

export async function verifyApiKey(
  key: string,
): Promise<{ id: string; userId: string } | undefined> {
  if (!isSuperpaperApiKey(key)) return;
  const result = await controlDb().query({
    apiKeys: { $: { where: { keyHash: apiKeyHash(key) }, limit: 1 } },
  });
  const record = result.apiKeys[0] as ApiKeyRecord | undefined;
  if (!record || record.revokedAt) return;
  return { id: record.id, userId: record.userId };
}
