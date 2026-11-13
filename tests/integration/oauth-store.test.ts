import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pkceChallenge } from "../../lib/oauth/core";
import { createApiKey } from "../../lib/server/api-key-store";
import { sql } from "../../lib/server/db";
import {
  describeAuthorizationRequest,
  exchangeAuthorizationCode,
  finishAuthorization,
  registerOAuthClient,
  revokeToken,
  rotateRefreshToken,
  verifyMcpAccessToken,
} from "../../lib/server/oauth-store";
import { createTestDatabase, testDatabaseUrl, useTestEnv } from "./database";

const redirectUri = "https://client.example/callback";
const verifier = "v".repeat(64);

describe.skipIf(!testDatabaseUrl)("OAuth store", () => {
  let drop: () => Promise<void>;
  let resource: string;

  beforeAll(async () => {
    const database = await createTestDatabase();
    drop = database.drop;
    useTestEnv(database.url);
    resource = `${process.env.APP_ORIGIN}/mcp`;
  });

  afterAll(async () => {
    await drop?.();
  });

  async function createUser() {
    const id = randomUUID();
    await sql()`insert into users (id, email) values (${id}, ${`${id}@superpaper.test`})`;
    return id;
  }

  async function register() {
    return registerOAuthClient({
      client_name: "Test client",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    });
  }

  async function authorize(
    userId: string,
    clientId: string,
    extra: { scope?: string; state?: string } = {},
  ) {
    const redirect = await finishAuthorization(userId, {
      clientId,
      redirectUri,
      responseType: "code",
      codeChallenge: pkceChallenge(verifier),
      codeChallengeMethod: "S256",
      approved: true,
      ...extra,
    });
    return new URL(redirect);
  }

  /** A signed-in user with a registered client and a fresh token pair. */
  async function issued(scope = "data:read data:write") {
    const userId = await createUser();
    const client = await register();
    const code = (
      await authorize(userId, client.client_id, { scope })
    ).searchParams.get("code") as string;
    const tokens = await exchangeAuthorizationCode({
      code,
      clientId: client.client_id,
      redirectUri,
      codeVerifier: verifier,
    });
    return { userId, clientId: client.client_id, tokens };
  }

  describe("client registration", () => {
    it("stores a public client and its redirect URIs", async () => {
      const client = await register();
      expect(client).toMatchObject({
        client_name: "Test client",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      });
      const [row] = await sql()`
        select client_name, redirect_uris from oauth_clients
        where client_id = ${client.client_id}
      `;
      expect(row).toEqual({
        client_name: "Test client",
        redirect_uris: [redirectUri],
      });

      const described = await describeAuthorizationRequest({
        clientId: client.client_id,
        redirectUri,
        responseType: "code",
        codeChallenge: pkceChallenge(verifier),
        codeChallengeMethod: "S256",
      });
      expect(described).toMatchObject({
        client: { clientId: client.client_id, clientName: "Test client" },
        redirectUri,
        scopes: ["schema:read", "data:read"],
        resource,
      });
    });

    it("rejects missing redirect URIs and confidential clients", async () => {
      await expect(registerOAuthClient({})).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        registerOAuthClient({
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "client_secret_basic",
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        registerOAuthClient({ redirect_uris: ["javascript:alert(1)"] }),
      ).rejects.toMatchObject({ status: 400, message: "invalid_redirect_uri" });
    });

    it("rejects unknown clients and unregistered redirect URIs", async () => {
      const client = await register();
      const request = {
        clientId: client.client_id,
        redirectUri,
        responseType: "code",
        codeChallenge: pkceChallenge(verifier),
        codeChallengeMethod: "S256",
      };
      await expect(
        describeAuthorizationRequest({ ...request, clientId: "nope" }),
      ).rejects.toMatchObject({ message: "invalid_client" });
      await expect(
        describeAuthorizationRequest({
          ...request,
          redirectUri: "https://evil.example/callback",
        }),
      ).rejects.toMatchObject({ message: "invalid_redirect_uri" });
      await expect(
        describeAuthorizationRequest({
          ...request,
          resource: "https://other.example/mcp",
        }),
      ).rejects.toMatchObject({ message: "invalid_target" });
    });
  });

  describe("authorization code", () => {
    it("redirects with an error when the user declines", async () => {
      const userId = await createUser();
      const client = await register();
      const redirect = new URL(
        await finishAuthorization(userId, {
          clientId: client.client_id,
          redirectUri,
          responseType: "code",
          codeChallenge: pkceChallenge(verifier),
          codeChallengeMethod: "S256",
          state: "xyz",
          approved: false,
        }),
      );
      expect(redirect.searchParams.get("error")).toBe("access_denied");
      expect(redirect.searchParams.get("state")).toBe("xyz");
      expect(redirect.searchParams.get("code")).toBeNull();
      const codes =
        await sql()`select 1 from oauth_codes where user_id = ${userId}`;
      expect(codes).toHaveLength(0);
    });

    it("exchanges a code once for a working token pair", async () => {
      const userId = await createUser();
      const client = await register();
      const redirect = await authorize(userId, client.client_id, {
        scope: "schema:read data:write",
        state: "abc",
      });
      expect(redirect.origin + redirect.pathname).toBe(redirectUri);
      expect(redirect.searchParams.get("state")).toBe("abc");
      const code = redirect.searchParams.get("code") as string;

      const [grant] = await sql()`
        select client_id, scopes, resource, revoked_at from oauth_grants
        where user_id = ${userId}
      `;
      expect(grant).toEqual({
        client_id: client.client_id,
        scopes: ["schema:read", "data:write"],
        resource,
        revoked_at: null,
      });
      const [storedCode] =
        await sql()`select code_hash from oauth_codes where user_id = ${userId}`;
      expect(storedCode.code_hash).not.toBe(code);

      const tokens = await exchangeAuthorizationCode({
        code,
        clientId: client.client_id,
        redirectUri,
        codeVerifier: verifier,
      });
      expect(tokens).toMatchObject({
        token_type: "Bearer",
        expires_in: 3600,
        scope: "schema:read data:write",
      });

      const auth = await verifyMcpAccessToken(tokens.access_token);
      expect(auth).toMatchObject({
        token: tokens.access_token,
        clientId: client.client_id,
        scopes: ["schema:read", "data:write"],
        resource: new URL(resource),
        extra: { userId },
      });
      expect(auth.expiresAt).toBeGreaterThan(Date.now() / 1000 + 3500);

      // The same code cannot be exchanged twice.
      await expect(
        exchangeAuthorizationCode({
          code,
          clientId: client.client_id,
          redirectUri,
          codeVerifier: verifier,
        }),
      ).rejects.toMatchObject({ status: 400, message: "invalid_grant" });
      const accessTokens =
        await sql()`select 1 from oauth_access_tokens where user_id = ${userId}`;
      expect(accessTokens).toHaveLength(1);
    });

    it("issues exactly one token pair for concurrent exchanges", async () => {
      const userId = await createUser();
      const client = await register();
      const code = (await authorize(userId, client.client_id)).searchParams.get(
        "code",
      ) as string;
      const exchange = () =>
        exchangeAuthorizationCode({
          code,
          clientId: client.client_id,
          redirectUri,
          codeVerifier: verifier,
        });
      const results = await Promise.allSettled([
        exchange(),
        exchange(),
        exchange(),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const accessTokens =
        await sql()`select 1 from oauth_access_tokens where user_id = ${userId}`;
      expect(accessTokens).toHaveLength(1);
    });

    it("rejects a wrong PKCE verifier, client, redirect URI, or resource", async () => {
      const userId = await createUser();
      const client = await register();
      const code = (await authorize(userId, client.client_id)).searchParams.get(
        "code",
      ) as string;
      const base = {
        code,
        clientId: client.client_id,
        redirectUri,
        codeVerifier: verifier,
      };
      await expect(
        exchangeAuthorizationCode({ ...base, codeVerifier: "w".repeat(64) }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
      await expect(
        exchangeAuthorizationCode({ ...base, clientId: "other" }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
      await expect(
        exchangeAuthorizationCode({
          ...base,
          redirectUri: "https://client.example/other",
        }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
      await expect(
        exchangeAuthorizationCode({
          ...base,
          resource: "https://other.example/mcp",
        }),
      ).rejects.toMatchObject({ message: "invalid_target" });
      await expect(
        exchangeAuthorizationCode({ ...base, code: "unknown" }),
      ).rejects.toMatchObject({ message: "invalid_grant" });

      // Failed attempts do not consume the code.
      await expect(exchangeAuthorizationCode(base)).resolves.toMatchObject({
        token_type: "Bearer",
      });
    });

    it("rejects an expired code", async () => {
      const userId = await createUser();
      const client = await register();
      const code = (await authorize(userId, client.client_id)).searchParams.get(
        "code",
      ) as string;
      await sql()`
        update oauth_codes set expires_at = now() - interval '1 second'
        where user_id = ${userId}
      `;
      await expect(
        exchangeAuthorizationCode({
          code,
          clientId: client.client_id,
          redirectUri,
          codeVerifier: verifier,
        }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
    });
  });

  describe("refresh tokens", () => {
    it("rotates within the same family and can narrow scopes", async () => {
      const { userId, clientId, tokens } = await issued();
      const rotated = await rotateRefreshToken({
        refreshToken: tokens.refresh_token,
        clientId,
        scope: "data:read",
      });
      expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
      expect(rotated.scope).toBe("data:read");
      await expect(
        verifyMcpAccessToken(rotated.access_token),
      ).resolves.toMatchObject({ scopes: ["data:read"] });

      const rows = await sql()`
        select family_id, rotated_at, revoked_at from oauth_refresh_tokens
        where user_id = ${userId}
        order by created_at
      `;
      expect(rows).toHaveLength(2);
      expect(rows[0].family_id).toBe(rows[1].family_id);
      expect(rows[0].rotated_at).toBeInstanceOf(Date);
      expect(rows[1].rotated_at).toBeNull();
      expect(rows.every((row) => row.revoked_at === null)).toBe(true);
    });

    it("keeps the granted scopes by default and refuses to widen them", async () => {
      const { clientId, tokens } = await issued("data:read");
      await expect(
        rotateRefreshToken({
          refreshToken: tokens.refresh_token,
          clientId,
          scope: "data:read data:write",
        }),
      ).rejects.toMatchObject({ message: "invalid_scope" });
      await expect(
        rotateRefreshToken({
          refreshToken: tokens.refresh_token,
          clientId,
          scope: "bogus",
        }),
      ).rejects.toMatchObject({ message: "invalid_scope" });
      const rotated = await rotateRefreshToken({
        refreshToken: tokens.refresh_token,
        clientId,
      });
      expect(rotated.scope).toBe("data:read");
    });

    it("revokes the whole family when a rotated token is reused", async () => {
      const { userId, clientId, tokens } = await issued();
      const rotated = await rotateRefreshToken({
        refreshToken: tokens.refresh_token,
        clientId,
      });

      await expect(
        rotateRefreshToken({ refreshToken: tokens.refresh_token, clientId }),
      ).rejects.toMatchObject({ status: 400, message: "invalid_grant" });

      const rows = await sql()`
        select revoked_at from oauth_refresh_tokens where user_id = ${userId}
      `;
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.revoked_at instanceof Date)).toBe(true);
      // The legitimate holder's newer refresh token no longer works either.
      await expect(
        rotateRefreshToken({ refreshToken: rotated.refresh_token, clientId }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
    });

    it("rotates only once under concurrent use and then revokes the family", async () => {
      const { userId, clientId, tokens } = await issued();
      const results = await Promise.allSettled(
        [1, 2, 3].map(() =>
          rotateRefreshToken({ refreshToken: tokens.refresh_token, clientId }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
      // The initial pair plus exactly one rotated pair.
      const refreshRows = await sql()`
        select revoked_at from oauth_refresh_tokens where user_id = ${userId}
      `;
      expect(refreshRows).toHaveLength(2);
      expect(refreshRows.every((row) => row.revoked_at instanceof Date)).toBe(
        true,
      );
    });

    it("rejects a refresh token for another client, resource, or after expiry", async () => {
      const { userId, clientId, tokens } = await issued();
      await expect(
        rotateRefreshToken({
          refreshToken: tokens.refresh_token,
          clientId: "other",
        }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
      await expect(
        rotateRefreshToken({
          refreshToken: tokens.refresh_token,
          clientId,
          resource: "https://other.example/mcp",
        }),
      ).rejects.toMatchObject({ message: "invalid_target" });
      await expect(
        rotateRefreshToken({ refreshToken: "unknown", clientId }),
      ).rejects.toMatchObject({ message: "invalid_grant" });

      await sql()`
        update oauth_refresh_tokens set expires_at = now() - interval '1 second'
        where user_id = ${userId}
      `;
      await expect(
        rotateRefreshToken({ refreshToken: tokens.refresh_token, clientId }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
    });
  });

  describe("revocation", () => {
    it("revokes an access token and the user's grants for that client", async () => {
      const { userId, tokens } = await issued();
      await revokeToken(tokens.access_token);
      await expect(
        verifyMcpAccessToken(tokens.access_token),
      ).rejects.toMatchObject({ code: "invalid_token" });
      const grants = await sql()`
        select revoked_at from oauth_grants where user_id = ${userId}
      `;
      expect(grants[0].revoked_at).toBeInstanceOf(Date);
    });

    it("revokes a refresh token's whole family", async () => {
      const { userId, clientId, tokens } = await issued();
      const rotated = await rotateRefreshToken({
        refreshToken: tokens.refresh_token,
        clientId,
      });
      await revokeToken(rotated.refresh_token);
      await expect(
        rotateRefreshToken({ refreshToken: rotated.refresh_token, clientId }),
      ).rejects.toMatchObject({ message: "invalid_grant" });
      const rows = await sql()`
        select revoked_at from oauth_refresh_tokens where user_id = ${userId}
      `;
      expect(rows.every((row) => row.revoked_at instanceof Date)).toBe(true);
      const grants = await sql()`
        select revoked_at from oauth_grants where user_id = ${userId}
      `;
      expect(grants[0].revoked_at).toBeInstanceOf(Date);
    });

    it("ignores unknown tokens", async () => {
      await expect(revokeToken("unknown")).resolves.toBeUndefined();
    });
  });

  describe("access token verification", () => {
    it("rejects unknown and expired tokens", async () => {
      await expect(verifyMcpAccessToken("unknown")).rejects.toMatchObject({
        code: "invalid_token",
      });
      const { userId, tokens } = await issued();
      await sql()`
        update oauth_access_tokens set expires_at = now() - interval '1 second'
        where user_id = ${userId}
      `;
      await expect(
        verifyMcpAccessToken(tokens.access_token),
      ).rejects.toMatchObject({ code: "invalid_token" });
    });

    it("rejects a token bound to another resource", async () => {
      const { userId, tokens } = await issued();
      await sql()`
        update oauth_access_tokens set resource = 'https://other.example/mcp'
        where user_id = ${userId}
      `;
      await expect(
        verifyMcpAccessToken(tokens.access_token),
      ).rejects.toMatchObject({ code: "invalid_token" });
    });

    it("accepts Superpaper API keys", async () => {
      const userId = await createUser();
      const { key, apiKey } = await createApiKey(userId, "MCP");
      await expect(verifyMcpAccessToken(key)).resolves.toMatchObject({
        token: key,
        clientId: `api-key:${apiKey.id}`,
        scopes: ["schema:read", "schema:write", "data:read", "data:write"],
        resource: new URL(resource),
        extra: { userId, apiKeyId: apiKey.id },
      });
    });
  });
});
