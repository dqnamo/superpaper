import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Auth } from "../src/auth";
import { Superpaper } from "../src/client";

const ORIGIN = "https://superpaper.test";

type Call = { url: string; body: Record<string, string> };

/** A fake Superpaper OAuth server, recording what it was sent. */
function server(
  handlers: Partial<Record<string, (body: Record<string, string>) => Response>>,
) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const raw = init?.body;
      const body =
        raw instanceof URLSearchParams
          ? Object.fromEntries(raw)
          : raw
            ? JSON.parse(String(raw))
            : {};
      calls.push({ url, body });
      const path = new URL(url).pathname;
      const handler = handlers[path];
      if (!handler) return new Response("not found", { status: 404 });
      return handler(body);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function tokens(n: number, expiresIn = 3600) {
  return Response.json({
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    expires_in: expiresIn,
    scope: "schema:read data:read data:write",
    user_id: "pairwise-user",
  });
}

function auth(extra: Partial<ConstructorParameters<typeof Auth>[0]> = {}) {
  return new Auth({
    origin: ORIGIN,
    appName: "Test app",
    scopes: ["schema:read", "data:read", "data:write"],
    ...extra,
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/app");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Signs in through the redirect, as a returning page load would. */
async function signedIn(expiresIn = 3600) {
  let navigated = "";
  server({
    "/oauth/register": () =>
      Response.json({ client_id: "client-1" }, { status: 201 }),
    "/oauth/token": () => tokens(1, expiresIn),
  });
  const first = auth({ navigate: (url) => (navigated = url) });
  await first.ready;
  await first.signIn();
  const state = new URL(navigated).searchParams.get("state");
  history.replaceState(null, "", `/app?code=the-code&state=${state}`);
  const back = auth();
  await back.ready;
  return back;
}

describe("signing in", () => {
  it("registers once and sends the person to consent with PKCE", async () => {
    const calls = server({
      "/oauth/register": () =>
        Response.json({ client_id: "client-1" }, { status: 201 }),
    });
    const urls: string[] = [];
    const client = auth({ navigate: (url) => urls.push(url) });
    await client.ready;
    expect(client.getState().status).toBe("signed-out");
    await client.signIn();
    await client.signIn();

    expect(calls.filter((c) => c.url.endsWith("/oauth/register"))).toEqual([
      {
        url: `${ORIGIN}/oauth/register`,
        body: {
          client_name: "Test app",
          redirect_uris: ["http://localhost:3000/app"],
          token_endpoint_auth_method: "none",
        },
      },
    ]);
    const url = new URL(urls[0]);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "http://localhost:3000/app",
      code_challenge_method: "S256",
      scope: "schema:read data:read data:write",
      resource: `${ORIGIN}/sync`,
    });
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
  });

  it("finishes on the way back, then cleans up the URL", async () => {
    const client = await signedIn();
    expect(client.getState()).toEqual({
      status: "signed-in",
      user: { id: "pairwise-user" },
    });
    expect(location.search).toBe("");
    expect(await client.getToken()).toBe("access-1");
  });

  it("ignores a redirect it didn't start", async () => {
    const calls = server({});
    history.replaceState(null, "", "/app?code=stolen&state=whatever");
    const client = auth();
    await client.ready;
    expect(client.getState().status).toBe("signed-out");
    expect(calls).toEqual([]);
  });

  it("reports a cancelled sign-in", async () => {
    let navigated = "";
    server({
      "/oauth/register": () =>
        Response.json({ client_id: "client-1" }, { status: 201 }),
    });
    const first = auth({ navigate: (url) => (navigated = url) });
    await first.ready;
    await first.signIn();
    const state = new URL(navigated).searchParams.get("state");
    history.replaceState(null, "", `/app?error=access_denied&state=${state}`);
    const back = auth();
    await back.ready;
    expect(back.getState().status).toBe("signed-out");
    expect(back.getState().error?.message).toBe("Sign-in was cancelled.");
  });
});

describe("tokens", () => {
  it("refreshes near expiry, once for concurrent callers", async () => {
    const client = await signedIn(30); // inside the one-minute margin
    let refreshes = 0;
    const calls = server({
      "/oauth/token": () => tokens(++refreshes + 1),
    });
    const [a, b] = await Promise.all([client.getToken(), client.getToken()]);
    expect([a, b]).toEqual(["access-2", "access-2"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({
      grant_type: "refresh_token",
      client_id: "client-1",
      refresh_token: "refresh-1",
      resource: `${ORIGIN}/sync`,
    });
    expect(await client.getToken()).toBe("access-2");
  });

  it("refreshes when the server refused the token", async () => {
    const client = await signedIn();
    server({ "/oauth/token": () => tokens(2) });
    expect(await client.getToken({ refresh: true })).toBe("access-2");
  });

  it("signs out when the refresh token is no good", async () => {
    const client = await signedIn();
    server({
      "/oauth/token": () =>
        Response.json({ error: "invalid_grant" }, { status: 400 }),
    });
    expect(await client.getToken({ refresh: true })).toBeNull();
    expect(client.getState().status).toBe("signed-out");
  });

  it("stays signed in when Superpaper can't be reached", async () => {
    const client = await signedIn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(client.getToken({ refresh: true })).rejects.toThrow();
    expect(client.getState().status).toBe("signed-in");
  });

  it("revokes and forgets on sign-out", async () => {
    const client = await signedIn();
    const calls = server({ "/oauth/revoke": () => new Response(null) });
    await client.signOut();
    expect(calls).toEqual([
      { url: `${ORIGIN}/oauth/revoke`, body: { token: "refresh-1" } },
    ]);
    expect(client.getState().status).toBe("signed-out");
    expect(await client.getToken()).toBeNull();
  });
});

describe("init", () => {
  it("needs a sync URL for a Superpaper other than superpaper.app", () => {
    expect(() => new Superpaper({ origin: ORIGIN })).toThrow(/syncUrl/);
  });

  it("needs a redirect URI with a fixed client id", () => {
    expect(() => new Superpaper({ clientId: "abc" })).toThrow(/redirectUri/);
  });
});
