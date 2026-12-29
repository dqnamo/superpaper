import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { pkceChallenge } from "@/lib/oauth/core";
import { api, connectMcp, createApiKey, signIn } from "./helpers";

const REDIRECT = "https://client.example/callback";
const RESOURCE = "https://superpaper.test/mcp";
const VERIFIER = "v".repeat(43);

async function register(name = "Test client") {
  const { status, body } = await api("/oauth/register", {
    method: "POST",
    body: { client_name: name, redirect_uris: [REDIRECT] },
  });
  expect(status).toBe(201);
  return body.client_id as string;
}

function authorizeParams(clientId: string, scope = "schema:read data:read") {
  return {
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    code_challenge: pkceChallenge(VERIFIER),
    code_challenge_method: "S256",
    scope,
    state: "abc",
    resource: RESOURCE,
  };
}

async function authorize(token: string, clientId: string, scope?: string) {
  const { body } = await api("/api/oauth/authorize", {
    method: "POST",
    token,
    body: { ...authorizeParams(clientId, scope), approved: true },
  });
  return new URL(body.redirect);
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function exchange(clientId: string, code: string, extra = {}) {
  return api("/oauth/token", {
    method: "POST",
    body: form({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      resource: RESOURCE,
      ...extra,
    }),
  });
}

async function refresh(clientId: string, token: string, scope?: string) {
  return api("/oauth/token", {
    method: "POST",
    body: form({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: token,
      resource: RESOURCE,
      ...(scope ? { scope } : {}),
    }),
  });
}

async function tokensFor(scope?: string) {
  const { token } = await signIn();
  const clientId = await register();
  const redirect = await authorize(token, clientId, scope);
  const exchanged = await exchange(
    clientId,
    redirect.searchParams.get("code") ?? "",
  );
  expect(exchanged.status).toBe(200);
  return { clientId, tokens: exchanged.body, session: token };
}

describe("OAuth", () => {
  it("describes a valid request for the consent screen", async () => {
    const clientId = await register("Claude");
    const params = new URLSearchParams(authorizeParams(clientId));
    const described = await api(`/api/oauth/authorize?${params}`);
    expect(described.body.request).toEqual({
      clientName: "Claude",
      destination: { kind: "web", host: "client.example" },
      scopes: ["schema:read", "data:read"],
    });
  });

  it("rejects bad registrations and bad authorization requests", async () => {
    expect(
      (await api("/oauth/register", { method: "POST", body: {} })).status,
    ).toBe(400);
    expect(
      (
        await api("/oauth/register", {
          method: "POST",
          body: {
            redirect_uris: [REDIRECT],
            token_endpoint_auth_method: "client_secret_post",
          },
        })
      ).status,
    ).toBe(400);
    const clientId = await register();
    for (const change of [
      { client_id: "unknown" },
      { redirect_uri: "https://evil.example/cb" },
      { code_challenge_method: "plain" },
      { resource: "https://elsewhere.example/mcp" },
    ]) {
      const params = new URLSearchParams({
        ...authorizeParams(clientId),
        ...change,
      });
      const described = await api(`/api/oauth/authorize?${params}`);
      expect(described.status).toBe(400);
      expect(described.body.error).toBeTruthy();
    }
  });

  it("redirects with access_denied when declined", async () => {
    const { token } = await signIn();
    const clientId = await register();
    const { body } = await api("/api/oauth/authorize", {
      method: "POST",
      token,
      body: { ...authorizeParams(clientId), approved: false },
    });
    const redirect = new URL(body.redirect);
    expect(redirect.searchParams.get("error")).toBe("access_denied");
    expect(redirect.searchParams.get("state")).toBe("abc");
    expect(redirect.searchParams.get("code")).toBeNull();
  });

  it("exchanges a code once, for tokens that work on MCP", async () => {
    const { token } = await signIn();
    const clientId = await register();
    const redirect = await authorize(token, clientId);
    expect(redirect.searchParams.get("state")).toBe("abc");
    const code = redirect.searchParams.get("code") ?? "";
    const [first, second] = await Promise.all([
      exchange(clientId, code),
      exchange(clientId, code),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 400]);
    const tokens = first.status === 200 ? first.body : second.body;
    expect(tokens).toMatchObject({
      token_type: "Bearer",
      expires_in: 3600,
      scope: "schema:read data:read",
    });
    const mcp = await connectMcp(tokens.access_token);
    const { schema } = await mcp.call("schema_get");
    expect(schema.entities.length).toBeGreaterThan(0);
    // Read-only scopes can't write.
    await expect(
      mcp.call("transact", {
        operations: [
          {
            action: "create",
            entity: "tags",
            data: { name: "x", createdAt: "2026-01-01T00:00:00Z" },
          },
        ],
      }),
    ).rejects.toThrow(/data:write/);
  });

  it("rejects a wrong verifier, client or redirect", async () => {
    const { token } = await signIn();
    const clientId = await register();
    const otherClient = await register();
    for (const extra of [
      { code_verifier: "w".repeat(43) },
      { client_id: otherClient },
      { redirect_uri: "https://client.example/other" },
    ]) {
      const redirect = await authorize(token, clientId);
      const result = await exchange(
        clientId,
        redirect.searchParams.get("code") ?? "",
        extra,
      );
      expect(result.status).toBe(400);
      expect(result.body.error).toBe("invalid_grant");
    }
  });

  it("rotates refresh tokens, can narrow scopes, and refuses to widen", async () => {
    const { clientId, tokens } = await tokensFor();
    const narrowed = await refresh(clientId, tokens.refresh_token, "data:read");
    expect(narrowed.status).toBe(200);
    expect(narrowed.body.scope).toBe("data:read");
    expect(narrowed.body.refresh_token).not.toBe(tokens.refresh_token);
    const widened = await refresh(
      clientId,
      narrowed.body.refresh_token,
      "data:write",
    );
    expect(widened.status).toBe(400);
  });

  it("revokes the whole family when a rotated token is reused", async () => {
    const { clientId, tokens } = await tokensFor();
    const rotated = await refresh(clientId, tokens.refresh_token);
    expect(rotated.status).toBe(200);
    const replay = await refresh(clientId, tokens.refresh_token);
    expect(replay.status).toBe(400);
    const after = await refresh(clientId, rotated.body.refresh_token);
    expect(after.status).toBe(400);
  });

  it("rotates only once under concurrent use", async () => {
    const { clientId, tokens } = await tokensFor();
    const results = await Promise.all([
      refresh(clientId, tokens.refresh_token),
      refresh(clientId, tokens.refresh_token),
    ]);
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
  });

  it("revokes access tokens", async () => {
    const { tokens } = await tokensFor();
    const revoked = await api("/oauth/revoke", {
      method: "POST",
      body: form({ token: tokens.access_token }),
    });
    expect(revoked.status).toBe(200);
    await expect(connectMcp(tokens.access_token)).rejects.toThrow();
  });

  it("stores only hashes of codes and tokens", async () => {
    const { tokens } = await tokensFor();
    const rows = await env.DB.prepare(
      "select token_hash from oauth_access_tokens",
    ).all<{ token_hash: string }>();
    expect(
      rows.results.some((row) => row.token_hash === tokens.access_token),
    ).toBe(false);
  });
});

describe("remembered approvals", () => {
  const resume = (
    session: string | undefined,
    clientId: string,
    change: Record<string, string> = {},
  ) =>
    api<{ redirect: string | null }>("/api/oauth/authorize/resume", {
      method: "POST",
      token: session,
      body: { ...authorizeParams(clientId), ...change },
    });
  const connectedApps = async (session: string) =>
    (await api("/api/connected-apps", { token: session })).body.apps;

  it("asks the first time, then not again, even after signing out", async () => {
    const { token } = await signIn();
    const clientId = await register();
    expect((await resume(token, clientId)).body.redirect).toBeNull();
    const first = await authorize(token, clientId);
    const { body: tokens } = await exchange(
      clientId,
      first.searchParams.get("code") ?? "",
    );
    await api("/oauth/revoke", {
      method: "POST",
      body: form({ token: tokens.refresh_token }),
    });
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400);

    const redirect = new URL(
      (await resume(token, clientId)).body.redirect ?? "",
    );
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get("state")).toBe("abc");
    const again = await exchange(
      clientId,
      redirect.searchParams.get("code") ?? "",
    );
    expect(again.status).toBe(200);
    const grants = await env.DB.prepare(
      "select count(*) as n from oauth_grants where client_id = ?",
    )
      .bind(clientId)
      .first<{ n: number }>();
    expect(grants?.n).toBe(1);
  });

  it("asks when anything about the request is new", async () => {
    const { token } = await signIn();
    const other = await signIn();
    const { body: client } = await api("/oauth/register", {
      method: "POST",
      body: { redirect_uris: [REDIRECT, "https://client.example/other"] },
    });
    const clientId = client.client_id;
    await authorize(token, clientId);
    const changes: Record<string, string>[] = [
      { scope: "schema:read data:read data:write" },
      { redirect_uri: "https://client.example/other" },
      { resource: "https://superpaper.test/sync" },
    ];
    for (const change of changes) {
      expect((await resume(token, clientId, change)).body.redirect).toBeNull();
    }
    expect((await resume(other.token, clientId)).body.redirect).toBeNull();
    expect((await resume(token, await register())).body.redirect).toBeNull();
    expect((await resume(undefined, clientId)).status).toBe(401);
    // Less access than before was already allowed.
    expect(
      (await resume(token, clientId, { scope: "data:read" })).body.redirect,
    ).toBeTruthy();
  });

  it("always asks for apps on the person's own device", async () => {
    const { token } = await signIn();
    for (const redirectUri of [
      "http://127.0.0.1:49152/callback",
      "cursor://auth/callback",
    ]) {
      const { body: client } = await api("/oauth/register", {
        method: "POST",
        body: { redirect_uris: [redirectUri] },
      });
      const change = { redirect_uri: redirectUri };
      await api("/api/oauth/authorize", {
        method: "POST",
        token,
        body: {
          ...authorizeParams(client.client_id),
          ...change,
          approved: true,
        },
      });
      expect(
        (await resume(token, client.client_id, change)).body.redirect,
      ).toBeNull();
      // Not signed in and not remembered, so there is nothing to disconnect.
      expect(await connectedApps(token)).toEqual([]);
    }
  });

  it("asks once more about approvals from before they were remembered", async () => {
    const { token } = await signIn();
    const clientId = await register();
    await authorize(token, clientId);
    await env.DB.prepare(
      "update oauth_grants set redirect_uri = null where client_id = ?",
    )
      .bind(clientId)
      .run();
    expect((await resume(token, clientId)).body.redirect).toBeNull();
  });

  it("lists connected apps, and disconnecting one ends all its access", async () => {
    const { clientId, tokens, session } = await tokensFor();
    const redirect = await authorize(session, clientId);
    expect(await connectedApps(session)).toEqual([
      {
        clientId,
        name: "Test client",
        destination: { kind: "web", host: "client.example" },
        scopes: ["schema:read", "data:read"],
        connectedAt: expect.any(String),
        lastUsedAt: expect.any(String),
      },
    ]);

    // Nobody else can see it or disconnect it.
    const other = await signIn();
    expect(await connectedApps(other.token)).toEqual([]);
    const path = `/api/connected-apps/${clientId}`;
    expect(
      (await api(path, { method: "DELETE", token: other.token })).status,
    ).toBe(404);
    await connectMcp(tokens.access_token);

    expect((await api(path, { method: "DELETE", token: session })).status).toBe(
      200,
    );
    expect(await connectedApps(session)).toEqual([]);
    await expect(connectMcp(tokens.access_token)).rejects.toThrow();
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400);
    const unused = redirect.searchParams.get("code") ?? "";
    expect((await exchange(clientId, unused)).status).toBe(400);
    expect((await resume(session, clientId)).body.redirect).toBeNull();
  });

  it("doesn't let an API key see or disconnect apps", async () => {
    const { token } = await signIn();
    const key = await createApiKey(token);
    expect((await api("/api/connected-apps", { token: key })).status).toBe(401);
    expect((await resume(key, await register())).status).toBe(401);
  });
});
