import {
  type AuthInfo,
  createMcpHandler,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import {
  isSuperpaperApiKey,
  SUPERPAPER_API_KEY_SCOPES,
} from "@/lib/api-keys/core";
import { hashToken, safeEqual } from "@/lib/security/crypto";
import { createWorkspaceMcpServer } from "./mcp";
import type { WorkspaceSnapshot } from "./workspace";

export { Workspace } from "./workspace";

/** Same hash as apiKeyHash in lib/server/api-key-store.ts. */
function apiKeyHash(key: string, pepper: string): string {
  return hashToken(`projectpaper-api-key:${key}`, pepper);
}

/**
 * Verifies a `pp_` API key against D1. OAuth access tokens are not ported in
 * the spike; they would be another D1 table checked the same way.
 */
async function verifyAccessToken(
  env: Env,
  origin: string,
  token: string,
): Promise<AuthInfo> {
  if (isSuperpaperApiKey(token)) {
    const row = await env.DB.prepare(
      "select id, user_id as userId from api_keys where key_hash = ? and revoked_at is null limit 1",
    )
      .bind(apiKeyHash(token, env.OAUTH_TOKEN_PEPPER))
      .first<{ id: string; userId: string }>();
    if (row) {
      return {
        token,
        clientId: `api-key:${row.id}`,
        scopes: [...SUPERPAPER_API_KEY_SCOPES],
        // As in lib/server/oauth-store.ts: the SDK wants an expiry, and keys
        // are re-checked on every request.
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        resource: new URL(`${origin}/mcp`),
        extra: { userId: row.userId, apiKeyId: row.id },
      };
    }
  }
  throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token.");
}

const mcp = (env: Env) =>
  createMcpHandler(
    (context) => createWorkspaceMcpServer(env, context.authInfo),
    { legacy: "stateless", responseMode: "auto" },
  );

async function serveMcp(request: Request, env: Env) {
  const origin = new URL(request.url).origin;
  const authenticate = requireBearerAuth({
    verifier: {
      verifyAccessToken: (token) => verifyAccessToken(env, origin, token),
    },
    resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/mcp`,
  });
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  return mcp(env).fetch(request, { authInfo: auth });
}

type ImportBody = {
  userId: string;
  snapshot: WorkspaceSnapshot;
  apiKeys?: {
    id: string;
    name: string;
    keyHash: string;
    hint: string;
    createdAt: number;
    revokedAt: number | null;
  }[];
};

/**
 * Loads one person's workspace exported from Postgres
 * (scripts/export-workspace.ts). Guarded by ADMIN_SECRET.
 */
async function serveImport(request: Request, env: Env) {
  const header = request.headers.get("authorization") ?? "";
  if (!env.ADMIN_SECRET || !safeEqual(header, `Bearer ${env.ADMIN_SECRET}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = (await request.json()) as ImportBody;
  if (typeof body.userId !== "string" || !body.snapshot) {
    return Response.json(
      { error: "userId and snapshot are required" },
      { status: 400 },
    );
  }
  const result = await env.WORKSPACE.getByName(body.userId).importSnapshot(
    body.snapshot,
  );
  if (!result.ok) {
    return Response.json({ error: result.message }, { status: result.status });
  }
  if (body.apiKeys?.length) {
    await env.DB.batch(
      body.apiKeys.map((key) =>
        env.DB.prepare(
          `insert into api_keys (id, user_id, name, key_hash, hint, created_at, revoked_at)
           values (?, ?, ?, ?, ?, ?, ?)
           on conflict (id) do update set revoked_at = excluded.revoked_at`,
        ).bind(
          key.id,
          body.userId,
          key.name,
          key.keyHash,
          key.hint,
          key.createdAt,
          key.revokedAt,
        ),
      ),
    );
  }
  return Response.json({ userId: body.userId, ...result.value });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return serveMcp(request, env);
    if (pathname === "/admin/import" && request.method === "POST") {
      return serveImport(request, env);
    }
    if (pathname === "/health") return new Response("OK");
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
