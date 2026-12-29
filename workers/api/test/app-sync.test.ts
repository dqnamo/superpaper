import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { pkceChallenge } from "@/lib/oauth/core";
import { SyncClient } from "@/lib/sync/client";
import { memoryStorage } from "@/lib/sync/memory-storage";
import { api, connectMcp, NOW, ORIGIN, signIn } from "./helpers";
import { socketClass, TestSocket } from "./sockets";

/**
 * Apps built with the Superpaper SDK: they sign in over OAuth from their own
 * origin and sync with an access token bound to the sync socket.
 */

const APP = "https://app.example";
const REDIRECT = `${APP}/callback`;
const SYNC = `${ORIGIN}/sync`;
const MCP = `${ORIGIN}/mcp`;
const VERIFIER = "s".repeat(43);

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function register() {
  const { body } = await api("/oauth/register", {
    method: "POST",
    headers: { origin: APP },
    body: { client_name: "Notes app", redirect_uris: [REDIRECT] },
  });
  return body.client_id as string;
}

/** Signs in, approves `scope` for a new app, and exchanges the code. */
async function appTokens(
  scope = "schema:read data:read data:write",
  resource = SYNC,
  session?: string,
) {
  const token = session ?? (await signIn()).token;
  const clientId = await register();
  const params = {
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    code_challenge: pkceChallenge(VERIFIER),
    code_challenge_method: "S256",
    scope,
    resource,
  };
  const described = await api(
    `/api/oauth/authorize?${new URLSearchParams(params)}`,
  );
  expect(described.status).toBe(200);
  const { body } = await api("/api/oauth/authorize", {
    method: "POST",
    token,
    body: { ...params, approved: true },
  });
  const code = new URL(body.redirect).searchParams.get("code") ?? "";
  const exchanged = await api("/oauth/token", {
    method: "POST",
    headers: { origin: APP },
    body: form({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      resource,
    }),
  });
  expect(exchanged.status).toBe(200);
  return {
    session: token,
    clientId,
    access: exchanged.body.access_token as string,
    refresh: exchanged.body.refresh_token as string,
    userId: exchanged.body.user_id as string,
    response: exchanged.response,
  };
}

/** Makes an app's access token expire in a few seconds; returns when. */
async function expireSoon(clientId: string) {
  const expiresAt = Date.now() + 3000;
  await env.DB.prepare(
    "update oauth_access_tokens set expires_at = ? where client_id = ?",
  )
    .bind(expiresAt, clientId)
    .run();
  return expiresAt;
}

const until = (time: number) =>
  new Promise((resolve) => setTimeout(resolve, time - Date.now() + 100));

const pushNote = (id: number, title: string) => ({
  t: "push" as const,
  mutations: [
    {
      clientId: "app-tab",
      id,
      name: "data.transact" as const,
      args: {
        operations: [
          {
            action: "create",
            entity: "notes",
            data: { title, createdAt: NOW, updatedAt: NOW },
          },
        ],
      },
    },
  ],
});

describe("OAuth from another origin", () => {
  it("answers CORS preflights and responses on the OAuth endpoints", async () => {
    for (const path of [
      "/oauth/register",
      "/oauth/token",
      "/oauth/revoke",
      "/.well-known/oauth-authorization-server",
    ]) {
      const preflight = await api(path, {
        method: "OPTIONS",
        headers: {
          origin: APP,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });
      expect(preflight.status).toBe(204);
      expect(
        preflight.response.headers.get("access-control-allow-origin"),
      ).toBe("*");
    }
    const { response } = await appTokens();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const failed = await api("/oauth/token", {
      method: "POST",
      body: form({ grant_type: "password", client_id: "x" }),
    });
    expect(failed.status).toBe(400);
    expect(failed.response.headers.get("access-control-allow-origin")).toBe(
      "*",
    );
  });

  it("gives each app its own stable id for the person", async () => {
    const { token } = await signIn();
    const first = await appTokens(undefined, SYNC, token);
    const second = await appTokens(undefined, SYNC, token);
    expect(first.userId).toMatch(/^[\w-]{40,}$/);
    expect(second.userId).not.toBe(first.userId);

    // A refresh, with or without `resource`, keeps the id and the binding.
    const refreshed = await api("/oauth/token", {
      method: "POST",
      body: form({
        grant_type: "refresh_token",
        client_id: first.clientId,
        refresh_token: first.refresh,
      }),
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.user_id).toBe(first.userId);
    const socket = await TestSocket.open(refreshed.body.access_token);
    await socket.hello();
    socket.close();
  });
});

describe("Sync with an app's OAuth token", () => {
  it("syncs and writes with a sync-bound token", async () => {
    const app = await appTokens();
    const socket = await TestSocket.open(app.access);
    const first = await socket.hello(0, ["app-tab"]);
    expect(first.schema?.spec.entities.map((e) => e.name)).toContain("notes");

    socket.send(pushNote(1, "From an app"));
    const next = await socket.sync();
    expect(next.at(-1)?.lmids["app-tab"]).toBe(1);
    expect(next.flatMap((part) => part.records ?? [])[0]?.data.title).toBe(
      "From an app",
    );
    socket.close();

    // The person sees it in Superpaper.
    const notes = await api("/api/entities/notes", { token: app.session });
    expect(notes.body.records.map((n: any) => n.title)).toEqual([
      "From an app",
    ]);
  });

  it("keeps sync and MCP tokens apart", async () => {
    const mcp = await appTokens(undefined, MCP);
    expect((await TestSocket.upgrade(mcp.access)).status).toBe(401);

    const sync = await appTokens();
    await expect(connectMcp(sync.access)).rejects.toThrow();
  });

  it("needs read scopes to connect", async () => {
    const app = await appTokens("data:read");
    expect((await TestSocket.upgrade(app.access)).status).toBe(403);
  });

  it("rejects every change from a read-only app", async () => {
    const app = await appTokens("schema:read data:read");
    const socket = await TestSocket.open(app.access);
    await socket.hello(0, ["app-tab"]);
    socket.send(pushNote(1, "Not allowed"));
    const rejected = await socket.next((m) => m.t === "rejected");
    expect(rejected).toMatchObject({ status: 403, mutationId: 1 });
    socket.close();
    const notes = await api("/api/entities/notes", { token: app.session });
    expect(notes.body.records).toEqual([]);
  });

  it("closes a socket once its token expires", {
    timeout: 20_000,
  }, async () => {
    const app = await appTokens();
    const expiresAt = await expireSoon(app.clientId);
    const socket = await TestSocket.open(app.access);
    await socket.hello(0, ["app-tab"]);
    await until(expiresAt);
    socket.send(pushNote(1, "Too late"));
    expect(await socket.closed).toBe(4401);
    const notes = await api("/api/entities/notes", { token: app.session });
    expect(notes.body.records).toEqual([]);
  });

  it("closes an app's sockets when it is disconnected, and only its own", async () => {
    const app = await appTokens();
    const other = await appTokens(undefined, SYNC, app.session);
    const socket = await TestSocket.open(app.access);
    const bystander = await TestSocket.open(other.access);
    await socket.hello(0, ["app-tab"]);
    await bystander.hello(0, ["app-tab"]);
    const { status } = await api(`/api/connected-apps/${app.clientId}`, {
      method: "DELETE",
      token: app.session,
    });
    expect(status).toBe(200);
    expect(await socket.closed).toBe(4401);
    expect((await TestSocket.upgrade(app.access)).status).toBe(401);
    bystander.send(pushNote(1, "Still here"));
    expect((await bystander.sync()).at(-1)?.lmids["app-tab"]).toBe(1);
    bystander.close();
  });

  it("lets SyncClient refresh an expired token and carry on", {
    timeout: 20_000,
  }, async () => {
    const app = await appTokens();
    const expiresAt = await expireSoon(app.clientId);
    let refresh = app.refresh;
    const calls: boolean[] = [];
    const sync = new SyncClient({
      url: "wss://superpaper.test/sync",
      storage: memoryStorage(),
      WebSocket: socketClass(),
      token: async ({ refresh: expired }) => {
        calls.push(expired);
        if (!expired) return app.access;
        const { body } = await api("/oauth/token", {
          method: "POST",
          body: form({
            grant_type: "refresh_token",
            client_id: app.clientId,
            refresh_token: refresh,
            resource: SYNC,
          }),
        });
        refresh = body.refresh_token;
        return body.access_token;
      },
    });
    await sync.whenReady();
    await until(expiresAt);
    const result = sync.mutate("data.transact", {
      operations: [
        {
          action: "upsert",
          entity: "notes",
          id: crypto.randomUUID(),
          data: { title: "After refresh", createdAt: NOW, updatedAt: NOW },
        },
      ],
    });
    expect(await result.server).toEqual({ type: "ok" });
    expect(calls).toEqual([false, true]);
    sync.close();
  });
});
