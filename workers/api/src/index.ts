import {
  createMcpHandler,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { describeRedirectTarget, OAUTH_SCOPES } from "@/lib/oauth/core";
import { safeEqual } from "@/lib/security/crypto";
import { SYNC_PROTOCOL } from "@/lib/sync/protocol";
import { listBackupDays, readWorkspaceBackup, runBackup } from "./backups";
import { deleteAccount } from "./control/account";
import { createApiKey, listApiKeys, revokeApiKey } from "./control/api-keys";
import {
  createSession,
  deleteSession,
  sendSignInCode,
  verifySessionToken,
  verifySignInCode,
} from "./control/auth";
import { disconnectApp, listConnectedApps } from "./control/connected-apps";
import { emailConfigured } from "./control/email";
import {
  errorResponse,
  HttpError,
  json,
  oauthErrorResponse,
  readJson,
} from "./control/http";
import { requireDataUser, requireUser } from "./control/identity";
import { importControl } from "./control/import";
import {
  describeAuthorizationRequest,
  exchangeAuthorizationCode,
  finishAuthorization,
  registerOAuthClient,
  resumeAuthorization,
  revokeToken,
  rotateRefreshToken,
  verifyMcpAccessToken,
  verifySyncAccessToken,
} from "./control/oauth";
import { createSuperpaperMcpServer, unwrap } from "./mcp";

import {
  SYNC_ACCESS_HEADER,
  type SyncSocketAccess,
} from "./workspace/workspace";

export { Workspace } from "./workspace/workspace";

/**
 * The Superpaper backend: the JSON API the web app calls, MCP, OAuth, and
 * the browser sync
 * socket. Shared tables are in D1; each person's workspace is a Workspace
 * Durable Object named by their user id.
 */

type Handler = (
  request: Request,
  env: Env,
  params: Record<string, string>,
) => Promise<Response> | Response;

const routes: [method: string, pattern: URLPattern, handler: Handler][] = [];

function route(method: string, pathname: string, handler: Handler) {
  routes.push([method, new URLPattern({ pathname }), handler]);
}

const workspaceOf = (env: Env, userId: string) =>
  env.WORKSPACE.getByName(userId);

// --- Sign-in and sessions ---------------------------------------------------

route("POST", "/api/auth/code", async (request, env) => {
  const body = await readJson(request);
  return json(await sendSignInCode(env, body.email));
});

route("POST", "/api/auth/verify", async (request, env) => {
  const body = await readJson(request);
  const { user } = await verifySignInCode(env, body.email, body.code);
  const token = await createSession(env, user.id);
  return json({ token, user });
});

/** Headless sign-up: the same emailed code, rewarded with a `pp_` key. */
route("POST", "/api/auth/api-key/request", async (request, env) => {
  const body = await readJson(request);
  return json(await sendSignInCode(env, body.email), { status: 202 });
});

route("POST", "/api/auth/api-key/exchange", async (request, env) => {
  const body = await readJson(request);
  const { user, created } = await verifySignInCode(env, body.email, body.code);
  const credential = await createApiKey(
    env,
    user.id,
    body.name ?? "Headless API access",
  );
  return json({ ...credential, accountCreated: created });
});

/**
 * What a new deployment still needs, for the sign-in screen to explain.
 * Says nothing about any account.
 */
route("GET", "/api/setup", (_request, env) =>
  json({ email: emailConfigured(env) }),
);

route("GET", "/api/session", async (request, env) => {
  const user = await requireUser(env, request);
  const schema = unwrap(await workspaceOf(env, user.id).getSchema());
  return json({ user, schema });
});

route("DELETE", "/api/session", async (request, env) => {
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    await deleteSession(env, authorization.slice(7));
  }
  return json({ signedOut: true });
});

route("DELETE", "/api/account", async (request, env) => {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  // The person types their email address to confirm, in the API as in the UI.
  const confirm =
    typeof body.confirm === "string" ? body.confirm.trim().toLowerCase() : "";
  if (!user.email || confirm !== user.email.toLowerCase()) {
    throw new HttpError(400, "Type your email address to confirm.");
  }
  await deleteAccount(env, user.id);
  return json({ deleted: true });
});

// --- API keys ---------------------------------------------------------------

route("GET", "/api/api-keys", async (request, env) => {
  const user = await requireUser(env, request);
  return json({ apiKeys: await listApiKeys(env, user.id) });
});

route("POST", "/api/api-keys", async (request, env) => {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  return json(await createApiKey(env, user.id, body.name), { status: 201 });
});

route("DELETE", "/api/api-keys/:apiKeyId", async (request, env, params) => {
  const user = await requireUser(env, request);
  await revokeApiKey(env, user.id, params.apiKeyId);
  return json({ revoked: true });
});

// --- Schema -----------------------------------------------------------------

route("GET", "/api/schema", async (request, env) => {
  const user = await requireDataUser(env, request);
  return json({ schema: unwrap(await workspaceOf(env, user.id).getSchema()) });
});

route("POST", "/api/schema/plan", async (request, env) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  const plan = unwrap(
    await workspaceOf(env, user.id).planSchema(body.schema, body.renames),
  );
  return json({ plan });
});

route("POST", "/api/schema/apply", async (request, env) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  return json({
    schema: unwrap(
      await workspaceOf(env, user.id).applySchema(body.planId, user.context),
    ),
  });
});

// --- Records ----------------------------------------------------------------

route("GET", "/api/entities/:entity", async (request, env, params) => {
  const user = await requireDataUser(env, request);
  const url = new URL(request.url);
  const sortField = url.searchParams.get("sort");
  const direction =
    url.searchParams.get("direction") === "asc" ? "asc" : "desc";
  const filters = url.searchParams.get("filters");
  let parsedFilters: unknown;
  try {
    parsedFilters = filters ? JSON.parse(filters) : undefined;
  } catch {
    throw new HttpError(400, "filters must be JSON.");
  }
  return json(
    unwrap(
      await workspaceOf(env, user.id).listRecords(params.entity, {
        limit: Number(url.searchParams.get("limit") ?? 50),
        offset: Number(url.searchParams.get("offset") ?? 0),
        sort: sortField ? { field: sortField, direction } : undefined,
        filters: parsedFilters,
      }),
    ),
  );
});

route("POST", "/api/entities/:entity", async (request, env, params) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  return json(
    unwrap(
      await workspaceOf(env, user.id).createRecord(
        params.entity,
        body.data,
        user.context,
      ),
    ),
    { status: 201 },
  );
});

route("PATCH", "/api/entities/:entity", async (request, env, params) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  return json(
    unwrap(
      await workspaceOf(env, user.id).updateRecord(
        params.entity,
        body.id,
        body.data,
        user.context,
      ),
    ),
  );
});

route("DELETE", "/api/entities/:entity", async (request, env, params) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  if (body.confirm !== true) {
    return json({ error: "Deletion requires confirm: true." }, { status: 400 });
  }
  return json(
    unwrap(
      await workspaceOf(env, user.id).deleteRecord(
        params.entity,
        body.id,
        user.context,
      ),
    ),
  );
});

for (const [method, unlink] of [
  ["POST", false],
  ["DELETE", true],
] as const) {
  route(method, "/api/links", async (request, env) => {
    const user = await requireDataUser(env, request);
    const body = await readJson(request);
    return json(
      unwrap(
        await workspaceOf(env, user.id).linkRecords(
          body.entity,
          body.id,
          body.label,
          body.targetIds,
          unlink,
          user.context,
        ),
      ),
    );
  });
}

// --- History ----------------------------------------------------------------

/** Change history, newest first. Query parameters as MCP's `history`. */
route("GET", "/api/history", async (request, env) => {
  const user = await requireDataUser(env, request);
  const params = new URL(request.url).searchParams;
  const number = (name: string) =>
    params.has(name) ? Number(params.get(name)) : undefined;
  const text = (name: string) => params.get(name) ?? undefined;
  const flag = (name: string) =>
    params.has(name) ? params.get(name) === "true" : undefined;
  const since = text("since");
  return json(
    unwrap(
      await workspaceOf(env, user.id).history({
        change: number("change"),
        limit: number("limit"),
        before: number("before"),
        since: since && /^\d+$/.test(since) ? Number(since) : since,
        actor: text("actor"),
        entity: text("entity"),
        record: text("record"),
        deleted: flag("deleted"),
        details: flag("details"),
      }),
    ),
  );
});

/**
 * Undoes changes ({ changes, dryRun?, force?, confirm }), or the latest
 * deletion of a record ({ record }).
 */
route("POST", "/api/history/undo", async (request, env) => {
  const user = await requireDataUser(env, request);
  const body = await readJson(request);
  const workspace = workspaceOf(env, user.id);
  if (typeof body.record === "string") {
    return json(
      unwrap(await workspace.undoDeletion(body.record, user.context)),
    );
  }
  return json(unwrap(await workspace.undo(body, user.context)));
});

// --- OAuth ------------------------------------------------------------------

function authorizationParams(source: URLSearchParams | Record<string, any>) {
  const value = (name: string) => {
    const raw =
      source instanceof URLSearchParams ? source.get(name) : source[name];
    return typeof raw === "string" ? raw : "";
  };
  return {
    clientId: value("client_id") || value("clientId"),
    redirectUri: value("redirect_uri") || value("redirectUri"),
    responseType: value("response_type") || value("responseType"),
    codeChallenge: value("code_challenge") || value("codeChallenge"),
    codeChallengeMethod:
      value("code_challenge_method") || value("codeChallengeMethod"),
    scope: value("scope"),
    state: value("state") || undefined,
    resource: value("resource") || undefined,
  };
}

/**
 * What the consent page shows: who is asking, for what, and where approval
 * sends the code. Invalid requests come back as { error } so the page can
 * explain instead of redirecting anywhere.
 */
route("GET", "/api/oauth/authorize", async (request, env) => {
  const params = authorizationParams(new URL(request.url).searchParams);
  try {
    const described = await describeAuthorizationRequest(env, params);
    return json({
      request: {
        clientName: described.client.clientName,
        destination: describeRedirectTarget(described.redirectUri),
        scopes: described.scopes,
      },
    });
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
});

route("POST", "/api/oauth/authorize", async (request, env) => {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  const redirect = await finishAuthorization(env, user.id, {
    ...authorizationParams(body),
    approved: body.approved === true,
  });
  return json({ redirect });
});

/**
 * Skips the consent screen for an app this person already allowed. Answers
 * { redirect: null } when the screen has to ask.
 */
route("POST", "/api/oauth/authorize/resume", async (request, env) => {
  const user = await requireUser(env, request);
  const redirect = await resumeAuthorization(
    env,
    user.id,
    authorizationParams(await readJson(request)),
  );
  return json({ redirect });
});

route("GET", "/api/connected-apps", async (request, env) => {
  const user = await requireUser(env, request);
  return json({ apps: await listConnectedApps(env, user.id) });
});

route(
  "DELETE",
  "/api/connected-apps/:clientId",
  async (request, env, params) => {
    const user = await requireUser(env, request);
    await disconnectApp(env, user.id, params.clientId);
    // Its tokens are gone; close what it opened with them.
    await workspaceOf(env, user.id).closeApp(params.clientId);
    return json({ disconnected: true });
  },
);

const oauthRoutes: Record<string, Handler> = {
  "/oauth/register": async (request, env) =>
    json(await registerOAuthClient(env, await readJson(request)), {
      status: 201,
    }),
  "/oauth/token": async (request, env) => {
    const form = await request.formData();
    const field = (name: string) =>
      form.get(name) ? String(form.get(name)) : undefined;
    const grantType = field("grant_type") ?? "";
    const clientId = field("client_id");
    if (!clientId) throw new HttpError(400, "invalid_client");
    const tokens =
      grantType === "authorization_code"
        ? await exchangeAuthorizationCode(env, {
            code: field("code") ?? "",
            clientId,
            redirectUri: field("redirect_uri") ?? "",
            codeVerifier: field("code_verifier") ?? "",
            resource: field("resource"),
          })
        : grantType === "refresh_token"
          ? await rotateRefreshToken(env, {
              refreshToken: field("refresh_token") ?? "",
              clientId,
              scope: field("scope"),
              resource: field("resource"),
            })
          : (() => {
              throw new HttpError(400, "unsupported_grant_type");
            })();
    return json(tokens, { headers: { pragma: "no-cache" } });
  },
  "/oauth/revoke": async (request, env) => {
    const form = await request.formData();
    const token = String(form.get("token") ?? "");
    if (token) await revokeToken(env, token);
    return new Response(null, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  },
};

/**
 * Apps built with the Superpaper SDK run the OAuth flow from their own
 * origin in the browser, so these endpoints answer cross-origin requests.
 * None of them reads cookies or any other ambient credential: registration
 * is open, and the token endpoint wants the PKCE verifier or a refresh
 * token, which only the app has.
 */
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function withCors(response: Response): Response {
  const result = new Response(response.body, response);
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    result.headers.set(name, value);
  }
  return result;
}

const corsPreflight: Handler = () =>
  new Response(null, { status: 204, headers: CORS_HEADERS });

for (const [pathname, handler] of Object.entries(oauthRoutes)) {
  route("OPTIONS", pathname, corsPreflight);
  route("POST", pathname, async (request, env, params) => {
    try {
      return withCors(await handler(request, env, params));
    } catch (error) {
      return withCors(oauthErrorResponse(error));
    }
  });
}

route("OPTIONS", "/.well-known/oauth-authorization-server", corsPreflight);
route("GET", "/.well-known/oauth-authorization-server", (_request, env) =>
  Response.json(
    {
      issuer: env.APP_ORIGIN,
      authorization_endpoint: `${env.APP_ORIGIN}/oauth/authorize`,
      token_endpoint: `${env.APP_ORIGIN}/oauth/token`,
      registration_endpoint: `${env.APP_ORIGIN}/oauth/register`,
      revocation_endpoint: `${env.APP_ORIGIN}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: OAUTH_SCOPES,
    },
    { headers: { "cache-control": "public, max-age=3600", ...CORS_HEADERS } },
  ),
);

const protectedResource: Handler = (_request, env) =>
  Response.json(
    {
      resource: `${env.APP_ORIGIN}/mcp`,
      authorization_servers: [env.APP_ORIGIN],
      scopes_supported: OAUTH_SCOPES,
      bearer_methods_supported: ["header"],
    },
    { headers: { "cache-control": "public, max-age=3600" } },
  );
route("GET", "/.well-known/oauth-protected-resource", protectedResource);
route("GET", "/.well-known/oauth-protected-resource/mcp", protectedResource);

// --- MCP --------------------------------------------------------------------

async function serveMcp(request: Request, env: Env) {
  // Browsers can't be tricked into calling MCP from another site.
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== env.APP_ORIGIN) {
    return Response.json(
      {
        error: "invalid_request",
        error_description: "Invalid Origin header.",
      },
      { status: 403 },
    );
  }
  const authenticate = requireBearerAuth({
    verifier: {
      verifyAccessToken: (token) => verifyMcpAccessToken(env, token),
    },
    resourceMetadataUrl: `${env.APP_ORIGIN}/.well-known/oauth-protected-resource/mcp`,
  });
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const handler = createMcpHandler(
    (context) => createSuperpaperMcpServer(env, context.authInfo),
    { legacy: "stateless", responseMode: "auto" },
  );
  return handler.fetch(request, { authInfo: auth });
}

for (const method of ["GET", "POST", "DELETE"]) {
  route(method, "/mcp", serveMcp);
}

// --- Sync -------------------------------------------------------------------

/**
 * Who a sync token belongs to and what its socket may do. Superpaper's own
 * web app signs in with a session token and gets everything; an app built
 * with the SDK brings an OAuth access token bound to the sync resource,
 * which needs `schema:read` and `data:read` to connect and `data:write` to
 * write, and stops working when it expires.
 */
async function syncAccess(
  env: Env,
  token: string,
): Promise<{ userId: string; access: SyncSocketAccess } | undefined> {
  const user = await verifySessionToken(env, token);
  if (user) return { userId: user.id, access: {} };
  const app = await verifySyncAccessToken(env, token);
  if (!app) return undefined;
  if (!app.scopes.includes("schema:read") || !app.scopes.includes("data:read"))
    throw new HttpError(
      403,
      "Syncing needs the schema:read and data:read scopes.",
    );
  return {
    userId: app.userId,
    access: {
      ...(app.scopes.includes("data:write") ? {} : { readOnly: true }),
      expiresAt: app.expiresAt,
      actor: { type: "app", id: app.clientId, name: app.clientName },
    },
  };
}

/**
 * The browser's sync socket. Browsers can't set headers on a WebSocket, so
 * the token comes as the second subprotocol, after SYNC_PROTOCOL.
 */
route("GET", "/sync", async (request, env) => {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade", { status: 426 });
  }
  const protocols = (request.headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((value) => value.trim());
  const token = protocols[0] === SYNC_PROTOCOL ? protocols[1] : undefined;
  const owner = token ? await syncAccess(env, token) : undefined;
  if (!owner) {
    return new Response("Your session is invalid or expired.", {
      status: 401,
    });
  }
  // Set here, always, so a browser can't send its own.
  const headers = new Headers(request.headers);
  headers.set(SYNC_ACCESS_HEADER, JSON.stringify(owner.access));
  return workspaceOf(env, owner.userId).fetch(
    new Request(request, { headers }),
  );
});

// --- Admin (data migration) -------------------------------------------------

function requireAdmin(request: Request, env: Env) {
  const header = request.headers.get("authorization") ?? "";
  if (!env.ADMIN_SECRET || !safeEqual(header, `Bearer ${env.ADMIN_SECRET}`)) {
    throw new HttpError(401, "unauthorized");
  }
}

/** Loads one person's workspace exported from Postgres. */
route("POST", "/admin/import/workspace", async (request, env) => {
  requireAdmin(request, env);
  const body = await readJson(request);
  if (typeof body.userId !== "string" || !body.snapshot) {
    throw new HttpError(400, "userId and snapshot are required.");
  }
  return json({
    userId: body.userId,
    ...unwrap(
      await workspaceOf(env, body.userId).importSnapshot(
        body.snapshot,
        body.force === true,
      ),
    ),
  });
});

/** Loads accounts, sessions, API keys and OAuth state exported from Postgres. */
route("POST", "/admin/import/control", async (request, env) => {
  requireAdmin(request, env);
  return json(await importControl(env, await readJson(request)));
});

// --- Admin (backups and restores) --------------------------------------------

/** What a workspace holds: counts, fingerprint and digest (checks). */
route("GET", "/admin/workspace/:userId", async (request, env, params) => {
  requireAdmin(request, env);
  return json(unwrap(await workspaceOf(env, params.userId).describe()));
});

/** Takes a backup now, as the nightly job does. */
route("POST", "/admin/backup", async (request, env) => {
  requireAdmin(request, env);
  return json(await runBackup(env));
});

route("GET", "/admin/backups", async (request, env) => {
  requireAdmin(request, env);
  return json({ days: await listBackupDays(env) });
});

/**
 * Rewinds one workspace to a time within the last 30 days ({ userId, at })
 * or to a bookmark ({ userId, bookmark }, e.g. the `undo` of a restore).
 */
route("POST", "/admin/restore/workspace", async (request, env) => {
  requireAdmin(request, env);
  const body = await readJson(request);
  if (typeof body.userId !== "string") {
    throw new HttpError(400, "userId is required.");
  }
  const at =
    body.at === undefined
      ? undefined
      : typeof body.at === "number"
        ? body.at
        : Date.parse(String(body.at));
  return json(
    unwrap(
      await workspaceOf(env, body.userId).restoreTo({
        at,
        bookmark: typeof body.bookmark === "string" ? body.bookmark : undefined,
      }),
    ),
  );
});

/** Replaces one workspace with its nightly backup from { userId, day }. */
route("POST", "/admin/restore/backup", async (request, env) => {
  requireAdmin(request, env);
  const body = await readJson(request);
  if (typeof body.userId !== "string" || typeof body.day !== "string") {
    throw new HttpError(400, "userId and day are required.");
  }
  const snapshot = await readWorkspaceBackup(env, body.day, body.userId);
  return json({
    userId: body.userId,
    day: body.day,
    ...unwrap(
      await workspaceOf(env, body.userId).importSnapshot(snapshot, true),
    ),
  });
});

route("GET", "/health", () => new Response("OK"));

export default {
  /** The nightly backup (triggers.crons in wrangler.jsonc). */
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runBackup(env).then((result) =>
        console.log(`[backup] ${JSON.stringify(result)}`),
      ),
    );
  },

  async fetch(request, rawEnv) {
    const url = new URL(request.url);
    // APP_ORIGIN is optional: a deployment reachable at one URL is that URL.
    const env = rawEnv.APP_ORIGIN?.trim()
      ? rawEnv
      : { ...rawEnv, APP_ORIGIN: url.origin };
    for (const [method, pattern, handler] of routes) {
      if (method !== request.method) continue;
      const match = pattern.exec({ pathname: url.pathname });
      if (!match) continue;
      try {
        return await handler(
          request,
          env,
          match.pathname.groups as Record<string, string>,
        );
      } catch (error) {
        return errorResponse(error);
      }
    }
    return json({ error: "Not found." }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
