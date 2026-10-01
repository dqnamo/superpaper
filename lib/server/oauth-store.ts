import "server-only";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { id } from "@superlayer/admin";
import { PROJECTPAPER_API_KEY_SCOPES } from "@/lib/api-keys/core";
import {
  isScopeSubset,
  type OAuthScope,
  parseScopes,
  validateRedirectUri,
  verifyPkce,
} from "@/lib/oauth/core";
import {
  isAccessTokenActive,
  isAuthorizationCodeInactive,
  isRefreshReuse,
} from "@/lib/oauth/token-state";
import { hashToken, randomToken } from "@/lib/security/crypto";
import { verifyApiKey } from "./api-key-store";
import { controlDb, HttpError } from "./control";
import { getServerEnv } from "./env";

const CODE_TTL = 5 * 60 * 1000;
const ACCESS_TTL = 60 * 60 * 1000;
const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;

type OAuthClientRecord = {
  id: string;
  clientId: string;
  clientName?: string;
  redirectUris: unknown;
};
type CodeRecord = {
  id: string;
  codeHash: string;
  userId: string;
  clientId: string;
  redirectUri: string;
  scopes: unknown;
  codeChallenge: string;
  resource: string;
  expiresAt: Date;
  consumedAt?: Date;
};
type AccessRecord = {
  id: string;
  tokenHash: string;
  userId: string;
  clientId: string;
  scopes: unknown;
  resource: string;
  expiresAt: Date;
  revokedAt?: Date;
};
type RefreshRecord = {
  id: string;
  tokenHash: string;
  familyId: string;
  userId: string;
  clientId: string;
  scopes: unknown;
  resource: string;
  expiresAt: Date;
  rotatedAt?: Date;
  revokedAt?: Date;
};

function tokenHash(token: string) {
  return hashToken(token, getServerEnv().OAUTH_TOKEN_PEPPER);
}

function expectedResource(resource?: string | null): string {
  const value = resource ?? `${getServerEnv().APP_ORIGIN}/mcp`;
  if (value !== `${getServerEnv().APP_ORIGIN}/mcp`)
    throw new HttpError(400, "invalid_target");
  return value;
}

export async function registerOAuthClient(input: unknown) {
  const body = (input ?? {}) as Record<string, unknown>;
  if (
    !Array.isArray(body.redirect_uris) ||
    !body.redirect_uris.length ||
    body.redirect_uris.some((uri) => typeof uri !== "string")
  ) {
    throw new HttpError(400, "redirect_uris is required.");
  }
  if (
    body.token_endpoint_auth_method &&
    body.token_endpoint_auth_method !== "none"
  ) {
    throw new HttpError(
      400,
      "Only public clients with token_endpoint_auth_method=none are supported.",
    );
  }
  let redirectUris: string[];
  try {
    redirectUris = (body.redirect_uris as string[]).map(validateRedirectUri);
  } catch {
    throw new HttpError(400, "invalid_redirect_uri");
  }
  const clientId = randomToken(24);
  await controlDb().transact(
    controlDb().tx.oauthClients[id()].update({
      clientId,
      clientName:
        typeof body.client_name === "string"
          ? body.client_name.slice(0, 120)
          : undefined,
      redirectUris,
      createdAt: new Date(),
    }),
  );
  return {
    client_id: clientId,
    client_name:
      typeof body.client_name === "string"
        ? body.client_name.slice(0, 120)
        : undefined,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

async function getClient(clientId: string): Promise<OAuthClientRecord> {
  const result = await controlDb().query({
    oauthClients: { $: { where: { clientId }, limit: 1 } },
  });
  const client = result.oauthClients[0] as OAuthClientRecord | undefined;
  if (!client) throw new HttpError(400, "invalid_client");
  return client;
}

function validateClientRedirect(
  client: OAuthClientRecord,
  redirectUri: string,
): string {
  let normalized: string;
  try {
    normalized = validateRedirectUri(redirectUri);
  } catch {
    throw new HttpError(400, "invalid_redirect_uri");
  }
  const registered = Array.isArray(client.redirectUris)
    ? client.redirectUris
    : [];
  if (!registered.includes(normalized))
    throw new HttpError(400, "invalid_redirect_uri");
  return normalized;
}

export async function describeAuthorizationRequest(input: {
  clientId: string;
  redirectUri: string;
  responseType?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  scope?: string;
  resource?: string;
}) {
  if (input.responseType !== "code")
    throw new HttpError(400, "unsupported_response_type");
  if (!input.codeChallenge || input.codeChallengeMethod !== "S256")
    throw new HttpError(400, "PKCE S256 is required.");
  const client = await getClient(input.clientId);
  let scopes: OAuthScope[];
  try {
    scopes = parseScopes(input.scope);
  } catch {
    throw new HttpError(400, "invalid_scope");
  }
  return {
    client,
    redirectUri: validateClientRedirect(client, input.redirectUri),
    scopes,
    resource: expectedResource(input.resource),
  };
}

export async function finishAuthorization(
  userId: string,
  input: Parameters<typeof describeAuthorizationRequest>[0] & {
    state?: string;
    approved: boolean;
  },
) {
  const request = await describeAuthorizationRequest(input);
  const redirect = new URL(request.redirectUri);
  if (!input.approved) {
    redirect.searchParams.set("error", "access_denied");
    if (input.state) redirect.searchParams.set("state", input.state);
    return redirect.toString();
  }
  const code = randomToken(32);
  const db = controlDb();
  await db.transact([
    db.tx.oauthGrants[id()].update({
      userId,
      clientId: input.clientId,
      scopes: request.scopes,
      resource: request.resource,
      createdAt: new Date(),
    }),
    db.tx.oauthCodes[id()].update({
      codeHash: tokenHash(code),
      userId,
      clientId: input.clientId,
      redirectUri: request.redirectUri,
      scopes: request.scopes,
      codeChallenge: input.codeChallenge as string,
      resource: request.resource,
      expiresAt: new Date(Date.now() + CODE_TTL),
      createdAt: new Date(),
    }),
  ]);
  redirect.searchParams.set("code", code);
  if (input.state) redirect.searchParams.set("state", input.state);
  return redirect.toString();
}

async function issueTokens(fields: {
  userId: string;
  clientId: string;
  scopes: OAuthScope[];
  resource: string;
  familyId?: string;
}) {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const familyId = fields.familyId ?? id();
  const now = new Date();
  const db = controlDb();
  await db.transact([
    db.tx.oauthAccessTokens[id()].update({
      tokenHash: tokenHash(accessToken),
      userId: fields.userId,
      clientId: fields.clientId,
      scopes: fields.scopes,
      resource: fields.resource,
      expiresAt: new Date(now.getTime() + ACCESS_TTL),
      createdAt: now,
    }),
    db.tx.oauthRefreshTokens[id()].update({
      tokenHash: tokenHash(refreshToken),
      familyId,
      userId: fields.userId,
      clientId: fields.clientId,
      scopes: fields.scopes,
      resource: fields.resource,
      expiresAt: new Date(now.getTime() + REFRESH_TTL),
      createdAt: now,
    }),
  ]);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TTL / 1000,
    refresh_token: refreshToken,
    scope: fields.scopes.join(" "),
  };
}

export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  resource?: string;
}) {
  const result = await controlDb().query({
    oauthCodes: { $: { where: { codeHash: tokenHash(input.code) }, limit: 1 } },
  });
  const code = result.oauthCodes[0] as CodeRecord | undefined;
  if (!code || isAuthorizationCodeInactive(code))
    throw new HttpError(400, "invalid_grant");
  let redirectUri: string;
  try {
    redirectUri = validateRedirectUri(input.redirectUri);
  } catch {
    throw new HttpError(400, "invalid_grant");
  }
  if (code.clientId !== input.clientId || code.redirectUri !== redirectUri)
    throw new HttpError(400, "invalid_grant");
  if (
    code.resource !== expectedResource(input.resource) ||
    !verifyPkce(input.codeVerifier, code.codeChallenge)
  )
    throw new HttpError(400, "invalid_grant");
  const db = controlDb();
  try {
    await db.transact([
      db.tx.oauthCodeUses[id()].update({
        codeHash: code.codeHash,
        createdAt: new Date(),
      }),
      db.tx.oauthCodes[code.id].update({ consumedAt: new Date() }),
    ]);
  } catch {
    throw new HttpError(400, "invalid_grant");
  }
  return issueTokens({
    userId: code.userId,
    clientId: code.clientId,
    scopes: parseScopes((code.scopes as string[]).join(" ")),
    resource: code.resource,
  });
}

async function revokeFamily(familyId: string) {
  const db = controlDb();
  const result = await db.query({
    oauthRefreshTokens: { $: { where: { familyId } } },
  });
  if (result.oauthRefreshTokens.length) {
    await db.transact(
      result.oauthRefreshTokens.map((token) =>
        db.tx.oauthRefreshTokens[token.id].update({ revokedAt: new Date() }),
      ),
    );
  }
}

async function revokeGrants(userId: string, clientId: string) {
  const db = controlDb();
  const result = await db.query({
    oauthGrants: { $: { where: { and: [{ userId }, { clientId }] } } },
  });
  if (result.oauthGrants.length) {
    await db.transact(
      result.oauthGrants.map((grant) =>
        db.tx.oauthGrants[grant.id].update({ revokedAt: new Date() }),
      ),
    );
  }
}

export async function rotateRefreshToken(input: {
  refreshToken: string;
  clientId: string;
  scope?: string;
  resource?: string;
}) {
  const result = await controlDb().query({
    oauthRefreshTokens: {
      $: { where: { tokenHash: tokenHash(input.refreshToken) }, limit: 1 },
    },
  });
  const refresh = result.oauthRefreshTokens[0] as RefreshRecord | undefined;
  if (
    !refresh ||
    refresh.clientId !== input.clientId ||
    new Date(refresh.expiresAt).getTime() <= Date.now()
  )
    throw new HttpError(400, "invalid_grant");
  if (isRefreshReuse(refresh)) {
    await revokeFamily(refresh.familyId);
    throw new HttpError(400, "invalid_grant");
  }
  if (refresh.resource !== expectedResource(input.resource))
    throw new HttpError(400, "invalid_target");
  const granted = parseScopes((refresh.scopes as string[]).join(" "));
  let requested: OAuthScope[];
  try {
    requested = parseScopes(input.scope, granted);
  } catch {
    throw new HttpError(400, "invalid_scope");
  }
  if (!isScopeSubset(requested, granted))
    throw new HttpError(400, "invalid_scope");
  const db = controlDb();
  try {
    await db.transact([
      db.tx.oauthRefreshUses[id()].update({
        tokenHash: refresh.tokenHash,
        createdAt: new Date(),
      }),
      db.tx.oauthRefreshTokens[refresh.id].update({
        rotatedAt: new Date(),
      }),
    ]);
  } catch {
    await revokeFamily(refresh.familyId);
    throw new HttpError(400, "invalid_grant");
  }
  return issueTokens({
    userId: refresh.userId,
    clientId: refresh.clientId,
    scopes: requested,
    resource: refresh.resource,
    familyId: refresh.familyId,
  });
}

export async function revokeToken(token: string) {
  const hash = tokenHash(token);
  const db = controlDb();
  const [accessResult, refreshResult] = await Promise.all([
    db.query({
      oauthAccessTokens: { $: { where: { tokenHash: hash }, limit: 1 } },
    }),
    db.query({
      oauthRefreshTokens: { $: { where: { tokenHash: hash }, limit: 1 } },
    }),
  ]);
  const access = accessResult.oauthAccessTokens[0] as AccessRecord | undefined;
  if (access) {
    await db.transact(
      db.tx.oauthAccessTokens[access.id].update({ revokedAt: new Date() }),
    );
    await revokeGrants(access.userId, access.clientId);
  }
  const refresh = refreshResult.oauthRefreshTokens[0] as
    | RefreshRecord
    | undefined;
  if (refresh) {
    await revokeFamily(refresh.familyId);
    await revokeGrants(refresh.userId, refresh.clientId);
  }
}

export async function verifyMcpAccessToken(token: string): Promise<AuthInfo> {
  const apiKey = await verifyApiKey(token);
  if (apiKey) {
    return {
      token,
      clientId: `api-key:${apiKey.id}`,
      scopes: [...PROJECTPAPER_API_KEY_SCOPES],
      resource: new URL(`${getServerEnv().APP_ORIGIN}/mcp`),
      extra: { userId: apiKey.userId, apiKeyId: apiKey.id },
    };
  }
  const result = await controlDb().query({
    oauthAccessTokens: {
      $: { where: { tokenHash: tokenHash(token) }, limit: 1 },
    },
  });
  const access = result.oauthAccessTokens[0] as AccessRecord | undefined;
  const expected = `${getServerEnv().APP_ORIGIN}/mcp`;
  if (!access || !isAccessTokenActive(access, expected)) {
    throw new OAuthError(
      OAuthErrorCode.InvalidToken,
      "The access token is invalid, expired, or revoked.",
    );
  }
  return {
    token,
    clientId: access.clientId,
    scopes: access.scopes as string[],
    expiresAt: Math.floor(new Date(access.expiresAt).getTime() / 1000),
    resource: new URL(access.resource),
    extra: { userId: access.userId },
  };
}
