import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pkceChallenge } from "../../lib/oauth/core";
import { STARTER_SCHEMA } from "../../lib/schema/starter";
import { deleteAccount } from "../../lib/server/account";
import { createApiKey, verifyApiKey } from "../../lib/server/api-key-store";
import {
  createSession,
  sendSignInCode,
  verifySessionToken,
  verifySignInCode,
} from "../../lib/server/auth";
import { transactData } from "../../lib/server/data-service";
import { sql } from "../../lib/server/db";
import {
  exchangeAuthorizationCode,
  finishAuthorization,
  registerOAuthClient,
  rotateRefreshToken,
  verifyMcpAccessToken,
} from "../../lib/server/oauth-store";
import { createSchemaPlan } from "../../lib/server/schema-service";
import { createView } from "../../lib/server/view-service";
import { createTestDatabase, testDatabaseUrl, useTestEnv } from "./database";

const emailed = vi.hoisted(() => new Map<string, string>());

vi.mock("../../lib/server/email", () => ({
  sendSignInCodeEmail: async (email: string, code: string) => {
    emailed.set(email, code);
  },
}));

const NOW = "2026-08-10T12:00:00.000Z";
const redirectUri = "https://client.example/callback";
const verifier = "v".repeat(64);

describe.skipIf(!testDatabaseUrl)("account deletion", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const database = await createTestDatabase();
    drop = database.drop;
    useTestEnv(database.url);
  });

  afterAll(async () => {
    await drop?.();
  });

  /** A signed-in person with data in every table that can hold theirs. */
  async function populatedAccount() {
    const email = `${randomUUID()}@superpaper.test`;
    await sendSignInCode(email);
    const { user } = await verifySignInCode(email, emailed.get(email));
    const session = await createSession(user.id);
    const { key } = await createApiKey(user.id, "Deletion test");

    await transactData(user.id, {
      operations: [
        {
          action: "create",
          entity: "notes",
          ref: "note",
          data: { title: "Private", createdAt: NOW, updatedAt: NOW },
        },
        {
          action: "create",
          entity: "tags",
          ref: "tag",
          data: { name: "secret", createdAt: NOW },
        },
        {
          action: "link",
          entity: "notes",
          id: "@note",
          label: "tags",
          targetIds: "@tag",
        },
      ],
    });
    await createView(user.id, { name: "All notes", query: { notes: {} } });
    await createSchemaPlan(user.id, STARTER_SCHEMA);

    const client = await registerOAuthClient({
      client_name: "Deletion test",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    });
    const authorize = async () =>
      new URL(
        await finishAuthorization(user.id, {
          clientId: client.client_id,
          redirectUri,
          responseType: "code",
          codeChallenge: pkceChallenge(verifier),
          codeChallengeMethod: "S256",
          scope: "data:read",
          approved: true,
        }),
      ).searchParams.get("code") as string;
    const tokens = await exchangeAuthorizationCode({
      code: await authorize(),
      clientId: client.client_id,
      redirectUri,
      codeVerifier: verifier,
    });
    // Leave an unexchanged authorization code behind too.
    await authorize();

    return {
      userId: user.id,
      email,
      session,
      key,
      clientId: client.client_id,
      tokens,
    };
  }

  /** Every table with a user_id column. */
  async function ownedTables() {
    const rows = await sql()<{ table_name: string }[]>`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'user_id'
      order by table_name`;
    return rows.map((row) => row.table_name);
  }

  async function ownedRowCounts(userId: string, email: string) {
    const counts: Record<string, number> = {};
    for (const table of await ownedTables()) {
      const [{ count }] = await sql()<{ count: number }[]>`
        select count(*)::int as count from ${sql()(table)}
        where user_id = ${userId}`;
      counts[table] = count;
    }
    const [{ users }] = await sql()<{ users: number }[]>`
      select count(*)::int as users from users where id = ${userId}`;
    const [{ codes }] = await sql()<{ codes: number }[]>`
      select count(*)::int as codes from auth_codes where email = ${email}`;
    return { ...counts, users, auth_codes: codes };
  }

  it("removes every row the person owns and nothing of anyone else's", async () => {
    const doomed = await populatedAccount();
    const survivor = await populatedAccount();

    expect(await ownedTables()).toEqual([
      "api_keys",
      "oauth_access_tokens",
      "oauth_codes",
      "oauth_grants",
      "oauth_refresh_tokens",
      "record_links",
      "records",
      "schema_plans",
      "sessions",
      "user_schemas",
      "views",
    ]);
    const before = await ownedRowCounts(doomed.userId, doomed.email);
    // Sanity check: the fixture really did write to every table.
    for (const [table, count] of Object.entries(before)) {
      expect(count, table).toBeGreaterThan(0);
    }
    const survivorBefore = await ownedRowCounts(
      survivor.userId,
      survivor.email,
    );

    await deleteAccount(doomed.userId);

    const after = await ownedRowCounts(doomed.userId, doomed.email);
    expect(after).toEqual(
      Object.fromEntries(Object.keys(before).map((table) => [table, 0])),
    );
    await expect(
      ownedRowCounts(survivor.userId, survivor.email),
    ).resolves.toEqual(survivorBefore);

    // None of the deleted person's credentials work any more.
    await expect(verifySessionToken(doomed.session)).resolves.toBeUndefined();
    await expect(verifyApiKey(doomed.key)).resolves.toBeUndefined();
    await expect(
      verifyMcpAccessToken(doomed.tokens.access_token),
    ).rejects.toMatchObject({ code: "invalid_token" });
    await expect(
      rotateRefreshToken({
        refreshToken: doomed.tokens.refresh_token,
        clientId: doomed.clientId,
      }),
    ).rejects.toMatchObject({ message: "invalid_grant" });

    // The survivor's still do.
    await expect(verifySessionToken(survivor.session)).resolves.toMatchObject({
      id: survivor.userId,
    });
    await expect(verifyApiKey(survivor.key)).resolves.toMatchObject({
      userId: survivor.userId,
    });
    await expect(
      verifyMcpAccessToken(survivor.tokens.access_token),
    ).resolves.toMatchObject({ extra: { userId: survivor.userId } });
  });

  it("lets the same email sign up again as a new, empty account", async () => {
    const doomed = await populatedAccount();
    await deleteAccount(doomed.userId);

    await sendSignInCode(doomed.email);
    const { user, created } = await verifySignInCode(
      doomed.email,
      emailed.get(doomed.email),
    );
    expect(created).toBe(true);
    expect(user.id).not.toBe(doomed.userId);
    const records =
      await sql()`select 1 from records where user_id = ${user.id}`;
    expect(records).toHaveLength(0);
  });

  it("is a no-op for an unknown account", async () => {
    await expect(deleteAccount(randomUUID())).resolves.toBeUndefined();
  });
});
