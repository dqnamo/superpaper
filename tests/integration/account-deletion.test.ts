import { randomBytes } from "node:crypto";
import { id } from "@superlayer/admin";
import { PlatformApi } from "@superlayer/platform";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pkceChallenge } from "../../lib/oauth/core";
import { STARTER_SCHEMA } from "../../lib/schema/starter";
import { deleteAccount } from "../../lib/server/account";
import { createApiKey, verifyApiKey } from "../../lib/server/api-key-store";
import { controlDb } from "../../lib/server/control";
import {
  exchangeAuthorizationCode,
  finishAuthorization,
  registerOAuthClient,
  rotateRefreshToken,
  verifyMcpAccessToken,
} from "../../lib/server/oauth-store";
import { createSchemaPlan } from "../../lib/server/schema-service";
import {
  AccountDeletingError,
  beginTenantDeletion,
  ensureTenant,
} from "../../lib/server/tenant";
import controlPerms from "../../superlayer.perms";
import controlSchema from "../../superlayer.schema";

const platformToken = process.env.SUPERLAYER_PLATFORM_TOKEN;
const redirectUri = "https://example.com/superpaper-deletion-test";

// Runs against a disposable control app as well as disposable data apps, so
// deleting accounts here never touches the production control app.
describe.skipIf(!platformToken)("account deletion", () => {
  const platform = new PlatformApi({ auth: { token: platformToken ?? "" } });
  const apps: string[] = [];

  beforeAll(async () => {
    const { app } = await platform.createApp({
      title: "superpaper-integration-control",
      schema: controlSchema,
      perms: controlPerms,
    });
    apps.push(app.id);
    process.env.NEXT_PUBLIC_SUPERLAYER_APP_ID = app.id;
    process.env.SUPERLAYER_APP_ADMIN_TOKEN = app.adminToken;
    process.env.DATA_APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.OAUTH_TOKEN_PEPPER = randomBytes(32).toString("base64");
    process.env.APP_ORIGIN = "http://localhost:3000";
  });

  afterAll(async () => {
    // Data apps the tests already deleted report as missing; that is fine.
    await Promise.allSettled(apps.map((appId) => platform.deleteApp(appId)));
  });

  async function signUp() {
    const email = `delete-${id()}@superpaper.test`;
    const user = await controlDb().auth.verifyToken(
      await controlDb().auth.createToken({ email }),
    );
    const tenant = await ensureTenant(user.id, email);
    apps.push(tenant.appId);
    return { user, tenant };
  }

  it("removes the data app, every owned record, and the sign-in", async () => {
    const { user, tenant } = await signUp();
    const { key } = await createApiKey(user.id, "Integration");
    await createSchemaPlan(user.id, STARTER_SCHEMA);
    const client = await registerOAuthClient({
      client_name: "Deletion test",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
    });
    const verifier = "v".repeat(64);
    const redirect = await finishAuthorization(user.id, {
      clientId: client.client_id,
      redirectUri,
      responseType: "code",
      codeChallenge: pkceChallenge(verifier),
      codeChallengeMethod: "S256",
      scope: "data:read",
      approved: true,
    });
    const tokens = await exchangeAuthorizationCode({
      code: new URL(redirect).searchParams.get("code") ?? "",
      clientId: client.client_id,
      redirectUri,
      codeVerifier: verifier,
    });
    const rotated = await rotateRefreshToken({
      refreshToken: tokens.refresh_token,
      clientId: client.client_id,
    });

    await deleteAccount(user.id);

    expect(await controlDb().auth.getUser({ id: user.id })).toBeNull();
    expect(await verifyApiKey(key)).toBeUndefined();
    await expect(
      verifyMcpAccessToken(rotated.access_token),
    ).rejects.toBeDefined();
    // This control app only ever held this account, so nothing may remain
    // apart from the OAuth client registration, which no account owns.
    const remaining = await controlDb().query({
      dataApps: {},
      dataAppClaims: {},
      schemaPlans: {},
      apiKeys: {},
      oauthGrants: {},
      oauthCodes: {},
      oauthCodeUses: {},
      oauthAccessTokens: {},
      oauthRefreshTokens: {},
      oauthRefreshUses: {},
    });
    for (const [entity, rows] of Object.entries(remaining)) {
      expect(rows, entity).toHaveLength(0);
    }
    await expect(platform.deleteApp(tenant.appId)).rejects.toMatchObject({
      body: { type: "record-not-found" },
    });

    // Running it again is harmless.
    await expect(deleteAccount(user.id)).resolves.toBeUndefined();
  });

  it("finishes an interrupted deletion instead of re-provisioning", async () => {
    const { user, tenant } = await signUp();
    // Simulate a crash right after the data app was deleted.
    await beginTenantDeletion(user.id);
    await platform.deleteApp(tenant.appId);

    await expect(ensureTenant(user.id)).rejects.toBeInstanceOf(
      AccountDeletingError,
    );
    await deleteAccount(user.id);

    expect(await controlDb().auth.getUser({ id: user.id })).toBeNull();
    const { dataApps } = await controlDb().query({
      dataApps: { $: { where: { userId: user.id } } },
    });
    expect(dataApps).toHaveLength(0);
  });
});
