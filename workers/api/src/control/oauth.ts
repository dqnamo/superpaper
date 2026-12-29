import {
  type AuthInfo,
  OAuthError,
  OAuthErrorCode,
} from "@modelcontextprotocol/server";
import { SUPERPAPER_API_KEY_SCOPES } from "@/lib/api-keys/core";
import { HttpError } from "@/lib/errors";
import {
  isRememberableRedirect,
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
import { verifyApiKey } from "./api-keys";

/**
 * OAuth 2.1 for MCP clients (dynamic registration, authorization code with
 * PKCE S256, refresh rotation with family revocation), on D1.
 *
 * D1 has no interactive transactions, so one-time steps (using a code,
 * rotating a refresh token) are a conditional UPDATE whose change count
 * decides who won, followed by the inserts. If the inserts then failed, the
 * code or token is simply spent: the failure mode is a re-authorization,
 * never a second use.
 */

const CODE_TTL = 5 * 60 * 1000;
const ACCESS_TTL = 60 * 60 * 1000;
const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;

type ClientRow = {
  id: string;
  client_id: string;
  client_name: string | null;
  redirect_uris: string;
};

export type OAuthClient = {
  clientId: string;
  clientName?: string;
  redirectUris: string[];
};

function tokenHash(env: Env, token: string) {
  return hashToken(token, env.OAUTH_TOKEN_PEPPER);
}

function mcpResource(env: Env) {
  return `${env.APP_ORIGIN}/mcp`;
}

/**
 * The sync socket, for apps built with the Superpaper SDK. Its tokens are
 * bound to it, so a token an app got for live sync can't be replayed at MCP
 * and an MCP client's token can't open a sync socket.
 */
export function syncResource(env: Env) {
  return `${env.APP_ORIGIN}/sync`;
}

/** The resource a request asks for; MCP when it doesn't say. */
function expectedResource(env: Env, resource?: string | null): string {
  const value = resource ?? mcpResource(env);
  if (value !== mcpResource(env) && value !== syncResource(env))
    throw new HttpError(400, "invalid_target");
  return value;
}

/**
 * A stable id for this person as seen by one client, so an app can keep one
 * person's offline copy apart from another's without learning the account
 * id, and two apps can't match up their users by it.
 */
function pairwiseUserId(env: Env, userId: string, clientId: string) {
  return hashToken(`pairwise:${clientId}:${userId}`, env.OAUTH_TOKEN_PEPPER);
}

export async function registerOAuthClient(env: Env, input: unknown) {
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
  const clientName =
    typeof body.client_name === "string"
      ? body.client_name.slice(0, 120)
      : undefined;
  await env.DB.prepare(
    "insert into oauth_clients (id, client_id, client_name, redirect_uris, created_at) values (?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      clientId,
      clientName ?? null,
      JSON.stringify(redirectUris),
      Date.now(),
    )
    .run();
  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

async function getClient(env: Env, clientId: string): Promise<OAuthClient> {
  const row = await env.DB.prepare(
    "select id, client_id, client_name, redirect_uris from oauth_clients where client_id = ? limit 1",
  )
    .bind(clientId)
    .first<ClientRow>();
  if (!row) throw new HttpError(400, "invalid_client");
  const redirectUris = JSON.parse(row.redirect_uris);
  return {
    clientId: row.client_id,
    clientName: row.client_name ?? undefined,
    redirectUris: Array.isArray(redirectUris) ? redirectUris : [],
  };
}

function validateClientRedirect(client: OAuthClient, redirectUri: string) {
  let normalized: string;
  try {
    normalized = validateRedirectUri(redirectUri);
  } catch {
    throw new HttpError(400, "invalid_redirect_uri");
  }
  if (!client.redirectUris.includes(normalized))
    throw new HttpError(400, "invalid_redirect_uri");
  return normalized;
}

export type AuthorizationRequest = {
  clientId: string;
  redirectUri: string;
  responseType?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  scope?: string;
  resource?: string;
};

export async function describeAuthorizationRequest(
  env: Env,
  input: AuthorizationRequest,
) {
  if (input.responseType !== "code")
    throw new HttpError(400, "unsupported_response_type");
  if (!input.codeChallenge || input.codeChallengeMethod !== "S256")
    throw new HttpError(400, "PKCE S256 is required.");
  const client = await getClient(env, input.clientId);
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
    resource: expectedResource(env, input.resource),
  };
}

/**
 * Whether this person already allowed this app the same access, at the same
 * address. Signing out of the app keeps that; disconnecting it in Settings
 * doesn't.
 */
async function isRemembered(
  env: Env,
  userId: string,
  clientId: string,
  request: Awaited<ReturnType<typeof describeAuthorizationRequest>>,
) {
  if (!isRememberableRedirect(request.redirectUri)) return false;
  const { results } = await env.DB.prepare(
    `select scopes from oauth_grants
     where user_id = ? and client_id = ? and resource = ? and redirect_uri = ?
       and revoked_at is null`,
  )
    .bind(userId, clientId, request.resource, request.redirectUri)
    .all<{ scopes: string }>();
  return results.some((grant) =>
    isScopeSubset(request.scopes, storedScopes(grant.scopes)),
  );
}

/**
 * Finishes the request without asking, if this person allowed it before.
 * Null means the consent screen has to ask.
 */
export async function resumeAuthorization(
  env: Env,
  userId: string,
  input: AuthorizationRequest & { state?: string },
) {
  const request = await describeAuthorizationRequest(env, input);
  if (!(await isRemembered(env, userId, input.clientId, request))) return null;
  return finishAuthorization(env, userId, { ...input, approved: true });
}

export async function finishAuthorization(
  env: Env,
  userId: string,
  input: AuthorizationRequest & { state?: string; approved: boolean },
) {
  const request = await describeAuthorizationRequest(env, input);
  const redirect = new URL(request.redirectUri);
  if (!input.approved) {
    redirect.searchParams.set("error", "access_denied");
    if (input.state) redirect.searchParams.set("state", input.state);
    return redirect.toString();
  }
  const code = randomToken(32);
  const now = Date.now();
  const statements = [
    env.DB.prepare(
      `insert into oauth_codes (id, code_hash, user_id, client_id, redirect_uri,
         scopes, code_challenge, resource, expires_at, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      tokenHash(env, code),
      userId,
      input.clientId,
      request.redirectUri,
      JSON.stringify(request.scopes),
      input.codeChallenge as string,
      request.resource,
      now + CODE_TTL,
      now,
    ),
  ];
  if (!(await isRemembered(env, userId, input.clientId, request))) {
    statements.push(
      env.DB.prepare(
        `insert into oauth_grants (id, user_id, client_id, scopes, resource,
           redirect_uri, created_at)
         values (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        userId,
        input.clientId,
        JSON.stringify(request.scopes),
        request.resource,
        request.redirectUri,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
  redirect.searchParams.set("code", code);
  if (input.state) redirect.searchParams.set("state", input.state);
  return redirect.toString();
}

async function issueTokens(
  env: Env,
  fields: {
    userId: string;
    clientId: string;
    scopes: OAuthScope[];
    resource: string;
    familyId?: string;
  },
) {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const familyId = fields.familyId ?? crypto.randomUUID();
  const now = Date.now();
  const scopes = JSON.stringify(fields.scopes);
  await env.DB.batch([
    env.DB.prepare(
      `insert into oauth_access_tokens (id, token_hash, user_id, client_id,
         scopes, resource, expires_at, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      tokenHash(env, accessToken),
      fields.userId,
      fields.clientId,
      scopes,
      fields.resource,
      now + ACCESS_TTL,
      now,
    ),
    env.DB.prepare(
      `insert into oauth_refresh_tokens (id, token_hash, family_id, user_id,
         client_id, scopes, resource, expires_at, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      tokenHash(env, refreshToken),
      familyId,
      fields.userId,
      fields.clientId,
      scopes,
      fields.resource,
      now + REFRESH_TTL,
      now,
    ),
  ]);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TTL / 1000,
    refresh_token: refreshToken,
    scope: fields.scopes.join(" "),
    user_id: pairwiseUserId(env, fields.userId, fields.clientId),
  };
}

function storedScopes(value: string): OAuthScope[] {
  return parseScopes((JSON.parse(value) as string[]).join(" "));
}

export async function exchangeAuthorizationCode(
  env: Env,
  input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    resource?: string;
  },
) {
  const code = await env.DB.prepare(
    `select id, user_id, client_id, redirect_uri, scopes, code_challenge,
       resource, expires_at, consumed_at
     from oauth_codes where code_hash = ? limit 1`,
  )
    .bind(tokenHash(env, input.code))
    .first<{
      id: string;
      user_id: string;
      client_id: string;
      redirect_uri: string;
      scopes: string;
      code_challenge: string;
      resource: string;
      expires_at: number;
      consumed_at: number | null;
    }>();
  if (
    !code ||
    isAuthorizationCodeInactive({
      consumedAt: code.consumed_at,
      expiresAt: code.expires_at,
    })
  )
    throw new HttpError(400, "invalid_grant");
  let redirectUri: string;
  try {
    redirectUri = validateRedirectUri(input.redirectUri);
  } catch {
    throw new HttpError(400, "invalid_grant");
  }
  if (code.client_id !== input.clientId || code.redirect_uri !== redirectUri)
    throw new HttpError(400, "invalid_grant");
  if (
    code.resource !== expectedResource(env, input.resource ?? code.resource) ||
    !verifyPkce(input.codeVerifier, code.code_challenge)
  )
    throw new HttpError(400, "invalid_grant");
  // One-time: only one concurrent exchange sees `consumed_at is null`.
  const consumed = await env.DB.prepare(
    "update oauth_codes set consumed_at = ? where id = ? and consumed_at is null",
  )
    .bind(Date.now(), code.id)
    .run();
  if (consumed.meta.changes !== 1) throw new HttpError(400, "invalid_grant");
  return issueTokens(env, {
    userId: code.user_id,
    clientId: code.client_id,
    scopes: storedScopes(code.scopes),
    resource: code.resource,
  });
}

function revokeFamily(env: Env, familyId: string, now: number) {
  return env.DB.prepare(
    "update oauth_refresh_tokens set revoked_at = ? where family_id = ? and revoked_at is null",
  ).bind(now, familyId);
}

export async function rotateRefreshToken(
  env: Env,
  input: {
    refreshToken: string;
    clientId: string;
    scope?: string;
    resource?: string;
  },
) {
  const refresh = await env.DB.prepare(
    `select id, family_id, user_id, client_id, scopes, resource, expires_at,
       rotated_at, revoked_at
     from oauth_refresh_tokens where token_hash = ? limit 1`,
  )
    .bind(tokenHash(env, input.refreshToken))
    .first<{
      id: string;
      family_id: string;
      user_id: string;
      client_id: string;
      scopes: string;
      resource: string;
      expires_at: number;
      rotated_at: number | null;
      revoked_at: number | null;
    }>();
  const now = Date.now();
  if (
    !refresh ||
    refresh.client_id !== input.clientId ||
    refresh.expires_at <= now
  )
    throw new HttpError(400, "invalid_grant");
  if (
    isRefreshReuse({
      rotatedAt: refresh.rotated_at,
      revokedAt: refresh.revoked_at,
    })
  ) {
    await revokeFamily(env, refresh.family_id, now).run();
    throw new HttpError(400, "invalid_grant");
  }
  if (
    refresh.resource !==
    expectedResource(env, input.resource ?? refresh.resource)
  )
    throw new HttpError(400, "invalid_target");
  const granted = storedScopes(refresh.scopes);
  let requested: OAuthScope[];
  try {
    requested = parseScopes(input.scope, granted);
  } catch {
    throw new HttpError(400, "invalid_scope");
  }
  if (!isScopeSubset(requested, granted))
    throw new HttpError(400, "invalid_scope");
  // If another request rotated or revoked this token since it was read,
  // nothing is issued and the family is revoked, as for a replay.
  const rotated = await env.DB.prepare(
    "update oauth_refresh_tokens set rotated_at = ? where id = ? and rotated_at is null and revoked_at is null",
  )
    .bind(now, refresh.id)
    .run();
  if (rotated.meta.changes !== 1) {
    await revokeFamily(env, refresh.family_id, now).run();
    throw new HttpError(400, "invalid_grant");
  }
  return issueTokens(env, {
    userId: refresh.user_id,
    clientId: refresh.client_id,
    scopes: requested,
    resource: refresh.resource,
    familyId: refresh.family_id,
  });
}

/**
 * Signs an app out: this token stops working, and so does the session it
 * belongs to if it's a refresh token. The person's approval stays, so signing
 * in again doesn't ask. `disconnectApp` is what takes that away.
 */
export async function revokeToken(env: Env, token: string) {
  const hash = tokenHash(env, token);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      "update oauth_access_tokens set revoked_at = coalesce(revoked_at, ?) where token_hash = ?",
    ).bind(now, hash),
    env.DB.prepare(
      `update oauth_refresh_tokens set revoked_at = ?
       where revoked_at is null and family_id =
         (select family_id from oauth_refresh_tokens where token_hash = ?)`,
    ).bind(now, hash),
  ]);
}

/** Resolves an MCP bearer token: a `pp_` API key or an OAuth access token. */
export async function verifyMcpAccessToken(
  env: Env,
  token: string,
): Promise<AuthInfo> {
  const apiKey = await verifyApiKey(env, token);
  if (apiKey) {
    return {
      token,
      clientId: `api-key:${apiKey.id}`,
      scopes: [...SUPERPAPER_API_KEY_SCOPES],
      // API keys don't expire, but the MCP SDK rejects tokens without an
      // expiry. Keys are re-verified on every request, so an hour is safe.
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      resource: new URL(mcpResource(env)),
      extra: {
        userId: apiKey.userId,
        apiKeyId: apiKey.id,
        actor: { type: "api_key", id: apiKey.id, name: apiKey.name },
      },
    };
  }
  const access = await env.DB.prepare(
    `select user_id, client_id, scopes, resource, expires_at, revoked_at
     from oauth_access_tokens where token_hash = ? limit 1`,
  )
    .bind(tokenHash(env, token))
    .first<{
      user_id: string;
      client_id: string;
      scopes: string;
      resource: string;
      expires_at: number;
      revoked_at: number | null;
    }>();
  if (
    !access ||
    !isAccessTokenActive(
      {
        revokedAt: access.revoked_at,
        expiresAt: access.expires_at,
        resource: access.resource,
      },
      mcpResource(env),
    )
  ) {
    throw new OAuthError(
      OAuthErrorCode.InvalidToken,
      "The access token is invalid, expired, or revoked.",
    );
  }
  return {
    token,
    clientId: access.client_id,
    scopes: JSON.parse(access.scopes) as string[],
    expiresAt: Math.floor(access.expires_at / 1000),
    resource: new URL(access.resource),
    extra: {
      userId: access.user_id,
      actor: {
        type: "app",
        id: access.client_id,
        name: await clientName(env, access.client_id),
      },
    },
  };
}

/** The name an OAuth client registered with, for change history. */
async function clientName(env: Env, clientId: string) {
  const row = await env.DB.prepare(
    "select client_name from oauth_clients where client_id = ? limit 1",
  )
    .bind(clientId)
    .first<{ client_name: string | null }>();
  return row?.client_name ?? null;
}

export type SyncAccess = {
  userId: string;
  clientId: string;
  clientName: string | null;
  scopes: OAuthScope[];
  /** Milliseconds since the epoch. */
  expiresAt: number;
};

/**
 * Resolves an OAuth access token issued for the sync socket. Returns
 * undefined for anything else: an unknown, expired or revoked token, or one
 * bound to MCP.
 */
export async function verifySyncAccessToken(
  env: Env,
  token: string,
): Promise<SyncAccess | undefined> {
  const access = await env.DB.prepare(
    `select user_id, client_id, scopes, resource, expires_at, revoked_at
     from oauth_access_tokens where token_hash = ? limit 1`,
  )
    .bind(tokenHash(env, token))
    .first<{
      user_id: string;
      client_id: string;
      scopes: string;
      resource: string;
      expires_at: number;
      revoked_at: number | null;
    }>();
  if (
    !access ||
    !isAccessTokenActive(
      {
        revokedAt: access.revoked_at,
        expiresAt: access.expires_at,
        resource: access.resource,
      },
      syncResource(env),
    )
  ) {
    return undefined;
  }
  return {
    userId: access.user_id,
    clientId: access.client_id,
    clientName: await clientName(env, access.client_id),
    scopes: storedScopes(access.scopes),
    expiresAt: access.expires_at,
  };
}
