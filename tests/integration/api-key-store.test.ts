import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  verifyApiKey,
} from "../../lib/server/api-key-store";
import { sql } from "../../lib/server/db";
import { createTestDatabase, testDatabaseUrl, useTestEnv } from "./database";

describe.skipIf(!testDatabaseUrl)("API key store", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const database = await createTestDatabase();
    drop = database.drop;
    useTestEnv(database.url);
  });

  afterAll(async () => {
    await drop?.();
  });

  async function createUser() {
    const id = randomUUID();
    await sql()`insert into users (id, email) values (${id}, ${`${id}@superpaper.test`})`;
    return id;
  }

  it("creates, lists, verifies, and revokes a hashed credential", async () => {
    const userId = await createUser();
    const otherUserId = await createUser();

    const created = await createApiKey(userId, "  My   CLI  ");
    expect(created.key).toMatch(/^pp_[A-Za-z0-9_-]{43}$/);
    expect(created.apiKey).toMatchObject({
      name: "My CLI",
      hint: `${created.key.slice(0, 11)}…${created.key.slice(-4)}`,
    });
    expect(new Date(created.apiKey.createdAt).toISOString()).toBe(
      created.apiKey.createdAt,
    );

    const [stored] =
      await sql()`select key_hash from api_keys where id = ${created.apiKey.id}`;
    expect(stored.key_hash).not.toContain(created.key);
    expect(stored.key_hash).not.toContain(created.key.slice(3));

    await expect(listApiKeys(userId)).resolves.toEqual([created.apiKey]);
    await expect(listApiKeys(otherUserId)).resolves.toEqual([]);
    await expect(verifyApiKey(created.key)).resolves.toEqual({
      id: created.apiKey.id,
      userId,
    });

    await expect(
      revokeApiKey(otherUserId, created.apiKey.id),
    ).rejects.toMatchObject({ status: 404 });
    await revokeApiKey(userId, created.apiKey.id);

    await expect(verifyApiKey(created.key)).resolves.toBeUndefined();
    await expect(listApiKeys(userId)).resolves.toEqual([]);
    // Revoking twice is "not found", not a silent success.
    await expect(revokeApiKey(userId, created.apiKey.id)).rejects.toMatchObject(
      { status: 404 },
    );
  });

  it("lists newest first", async () => {
    const userId = await createUser();
    const first = await createApiKey(userId, "First");
    const second = await createApiKey(userId, "Second");
    expect((await listApiKeys(userId)).map((key) => key.id)).toEqual([
      second.apiKey.id,
      first.apiKey.id,
    ]);
  });

  it("rejects invalid names", async () => {
    const userId = await createUser();
    await expect(createApiKey(userId, "   ")).rejects.toMatchObject({
      status: 400,
    });
    await expect(createApiKey(userId, 42)).rejects.toMatchObject({
      status: 400,
    });
    await expect(createApiKey(userId, "x".repeat(81))).rejects.toMatchObject({
      status: 400,
    });
    await expect(listApiKeys(userId)).resolves.toEqual([]);
  });

  it("treats malformed or unknown keys and ids as not found", async () => {
    const userId = await createUser();
    await expect(verifyApiKey("not-a-key")).resolves.toBeUndefined();
    await expect(verifyApiKey(`pp_${"a".repeat(43)}`)).resolves.toBeUndefined();
    await expect(revokeApiKey(userId, "not-a-uuid")).rejects.toMatchObject({
      status: 404,
    });
    await expect(revokeApiKey(userId, randomUUID())).rejects.toMatchObject({
      status: 404,
    });
  });
});
