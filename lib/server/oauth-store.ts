import "server-only";
import { randomUUID } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { SUPERPAPER_API_KEY_SCOPES } from "@/lib/api-keys/core";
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
import { HttpError } from "./control";
import { sql, type Transaction, transaction } from "./db";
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
  userId: string;
  clientId: string;
  redirectUri: string;
  scopes: unknown;
  codeChallenge: string;
  resource: string;
  expiresAt: Date;
  consumedAt: Date | null;
};
type AccessRecord = {
  id: string;
  userId: string;
  clientId: string;
  scopes: unknown;
  resource: string;
  expiresAt: Date;
  revokedAt: Date | null;
};
type RefreshRecord = {
  id: string;
  familyId: string;
  userId: string;
  clientId: string;
  scopes: unknown;
  resource: string;
  expiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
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
  const clientName =
    typeof body.client_name === "string"
      ? body.client_name.slice(0, 120)
      : undefined;
  await sql()`
    insert into oauth_clients (id, client_id, client_name, redirect_uris)
    values (
      ${randomUUID()},
      ${clientId},
      ${clientName ?? null},
      ${sql().json(redirectUris)}
    )
  `;
  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

async function getClient(clientId: string): Promise<OAuthClientRecord> {
  const [client] = await sql()<OAuthClientRecord[]>`
    select
      id,
      client_id as "clientId",
      client_name as "clientName",
      redirect_uris as "redirectUris"
    from oauth_clients
    where client_id = ${clientId}
    limit 1
  `;
  if (!client) throw new HttpError(400, "invalid_client");
  return { ...client, clientName: client.clientName ?? undefined };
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
  await transaction(async (tx) => {
    await tx`
      insert into oauth_grants (id, user_id, client_id, scopes, resource)
      values (
        ${randomUUID()},
        ${userId},
        ${input.clientId},
        ${tx.json(request.scopes)},
        ${request.resource}
      )
    `;
    await tx`
      insert into oauth_codes (
        id, code_hash, user_id, client_id, redirect_uri, scopes,
        code_challenge, resource, expires_at
      )
      values (
        ${randomUUID()},
        ${tokenHash(code)},
        ${userId},
        ${input.clientId},
        ${request.redirectUri},
        ${tx.json(request.scopes)},
        ${input.codeChallenge as string},
        ${request.resource},
        ${new Date(Date.now() + CODE_TTL)}
      )
    `;
  });
  redirect.searchParams.set("code", code);
  if (input.state) redirect.searchParams.set("state", input.state);
  return redirect.toString();
}

async function issueTokens(
  tx: Transaction,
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
  const familyId = fields.familyId ?? randomUUID();
  const now = Date.now();
  await tx`
    insert into oauth_access_tokens (
      id, token_hash, user_id, client_id, scopes, resource, expires_at
    )
    values (
      ${randomUUID()},
      ${tokenHash(accessToken)},
      ${fields.userId},
      ${fields.clientId},
      ${tx.json(fields.scopes)},
      ${fields.resource},
      ${new Date(now + ACCESS_TTL)}
    )
  `;
  await tx`
    insert into oauth_refresh_tokens (
      id, token_hash, family_id, user_id, client_id, scopes, resource,
      expires_at
    )
    values (
      ${randomUUID()},
      ${tokenHash(refreshToken)},
      ${familyId},
      ${fields.userId},
      ${fields.clientId},
      ${tx.json(fields.scopes)},
      ${fields.resource},
      ${new Date(now + REFRESH_TTL)}
    )
  `;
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
  const [code] = await sql()<CodeRecord[]>`
    select
      id,
      user_id as "userId",
      client_id as "clientId",
      redirect_uri as "redirectUri",
      scopes,
      code_challenge as "codeChallenge",
      resource,
      expires_at as "expiresAt",
      consumed_at as "consumedAt"
    from oauth_codes
    where code_hash = ${tokenHash(input.code)}
    limit 1
  `;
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
  // Consuming the code and issuing its tokens commit together. The
  // conditional update makes the code one-time even under concurrent
  // exchanges: only one of them can see `consumed_at is null`.
  return transaction(async (tx) => {
    const consumed = await tx`
      update oauth_codes set consumed_at = now()
      where id = ${code.id} and consumed_at is null
      returning id
    `;
    if (!consumed.length) throw new HttpError(400, "invalid_grant");
    return issueTokens(tx, {
      userId: code.userId,
      clientId: code.clientId,
      scopes: parseScopes((code.scopes as string[]).join(" ")),
      resource: code.resource,
    });
  });
}

async function revokeFamily(
  db: ReturnType<typeof sql> | Transaction,
  familyId: string,
) {
  await db`
    update oauth_refresh_tokens set revoked_at = now()
    where family_id = ${familyId} and revoked_at is null
  `;
}

async function revokeGrants(tx: Transaction, userId: string, clientId: string) {
  await tx`
    update oauth_grants set revoked_at = now()
    where user_id = ${userId}
      and client_id = ${clientId}
      and revoked_at is null
  `;
}

export async function rotateRefreshToken(input: {
  refreshToken: string;
  clientId: string;
  scope?: string;
  resource?: string;
}) {
  const [refresh] = await sql()<RefreshRecord[]>`
    select
      id,
      family_id as "familyId",
      user_id as "userId",
      client_id as "clientId",
      scopes,
      resource,
      expires_at as "expiresAt",
      rotated_at as "rotatedAt",
      revoked_at as "revokedAt"
    from oauth_refresh_tokens
    where token_hash = ${tokenHash(input.refreshToken)}
    limit 1
  `;
  if (
    !refresh ||
    refresh.clientId !== input.clientId ||
    new Date(refresh.expiresAt).getTime() <= Date.now()
  )
    throw new HttpError(400, "invalid_grant");
  if (isRefreshReuse(refresh)) {
    await revokeFamily(sql(), refresh.familyId);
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
  // Rotation and the new pair commit together. If another request rotated or
  // revoked this token since it was read, nothing is issued and the family is
  // revoked, exactly as for a replayed refresh token.
  const tokens = await transaction(async (tx) => {
    const rotated = await tx`
      update oauth_refresh_tokens set rotated_at = now()
      where id = ${refresh.id} and rotated_at is null and revoked_at is null
      returning id
    `;
    if (!rotated.length) return undefined;
    return issueTokens(tx, {
      userId: refresh.userId,
      clientId: refresh.clientId,
      scopes: requested,
      resource: refresh.resource,
      familyId: refresh.familyId,
    });
  });
  if (!tokens) {
    await revokeFamily(sql(), refresh.familyId);
    throw new HttpError(400, "invalid_grant");
  }
  return tokens;
}

export async function revokeToken(token: string) {
  const hash = tokenHash(token);
  await transaction(async (tx) => {
    const [access] = await tx<{ userId: string; clientId: string }[]>`
      update oauth_access_tokens set revoked_at = coalesce(revoked_at, now())
      where token_hash = ${hash}
      returning user_id as "userId", client_id as "clientId"
    `;
    if (access) await revokeGrants(tx, access.userId, access.clientId);
    const [refresh] = await tx<
      Pick<RefreshRecord, "familyId" | "userId" | "clientId">[]
    >`
      select
        family_id as "familyId",
        user_id as "userId",
        client_id as "clientId"
      from oauth_refresh_tokens
      where token_hash = ${hash}
      limit 1
    `;
    if (refresh) {
      await revokeFamily(tx, refresh.familyId);
      await revokeGrants(tx, refresh.userId, refresh.clientId);
    }
  });
}

export async function verifyMcpAccessToken(token: string): Promise<AuthInfo> {
  const apiKey = await verifyApiKey(token);
  if (apiKey) {
    return {
      token,
      clientId: `api-key:${apiKey.id}`,
      scopes: [...SUPERPAPER_API_KEY_SCOPES],
      // API keys don't expire, but the MCP SDK rejects tokens without an
      // expiry. Keys are re-verified on every request, so an hour is safe.
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      resource: new URL(`${getServerEnv().APP_ORIGIN}/mcp`),
      extra: { userId: apiKey.userId, apiKeyId: apiKey.id },
    };
  }
  const [access] = await sql()<AccessRecord[]>`
    select
      id,
      user_id as "userId",
      client_id as "clientId",
      scopes,
      resource,
      expires_at as "expiresAt",
      revoked_at as "revokedAt"
    from oauth_access_tokens
    where token_hash = ${tokenHash(token)}
    limit 1
  `;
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
