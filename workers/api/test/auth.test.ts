import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, createApiKey, requestCode, signIn } from "./helpers";

describe("email sign-in", () => {
  it("creates the account on first sign-in and opens its workspace", async () => {
    const { token, user, email } = await signIn();
    expect(token).toMatch(/^sps_/);
    expect(user.email).toBe(email);
    const session = await api("/api/session", { token });
    expect(session.status).toBe(200);
    expect(session.body.user).toEqual(user);
    expect(
      session.body.schema.entities.map((entity: any) => entity.name),
    ).toEqual(["notes", "tags", "tasks"]);
  });

  it("signs the same address into the same account", async () => {
    const email = `${crypto.randomUUID()}@Example.com`;
    const first = await signIn(email);
    const second = await signIn(email.toLowerCase());
    expect(second.user.id).toBe(first.user.id);
  });

  it("rejects a wrong code, and locks the code after five tries", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const code = await requestCode(email);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await api("/api/auth/verify", {
        method: "POST",
        body: { email, code: wrong },
      });
      expect(result.status).toBe(401);
    }
    const locked = await api("/api/auth/verify", {
      method: "POST",
      body: { email, code },
    });
    expect(locked.status).toBe(401);
  });

  it("uses each code once", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const code = await requestCode(email);
    const verify = () =>
      api("/api/auth/verify", { method: "POST", body: { email, code } });
    const results = await Promise.all([verify(), verify()]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 401]);
  });

  it("rate limits codes per address", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    for (let index = 0; index < 5; index += 1) await requestCode(email);
    const limited = await api("/api/auth/code", {
      method: "POST",
      body: { email },
    });
    expect(limited.status).toBe(429);
  });

  it("validates the address and code format", async () => {
    expect(
      (await api("/api/auth/code", { method: "POST", body: { email: "x" } }))
        .status,
    ).toBe(400);
    expect(
      (
        await api("/api/auth/verify", {
          method: "POST",
          body: { email: "a@b.co", code: "12" },
        })
      ).status,
    ).toBe(400);
  });

  it("signs out everywhere", async () => {
    const { token } = await signIn();
    expect(
      (await api("/api/session", { method: "DELETE", token })).status,
    ).toBe(200);
    expect((await api("/api/session", { token })).status).toBe(401);
  });

  it("exchanges a code for an API key without a browser session", async () => {
    const email = `${crypto.randomUUID()}@example.com`;
    const log = await requestCode(email); // same code store as /request
    const request = await api("/api/auth/api-key/request", {
      method: "POST",
      body: { email },
    });
    expect(request.status).toBe(202);
    expect(log).toMatch(/^\d{6}$/);
    const code = await requestCode(email);
    const exchange = await api("/api/auth/api-key/exchange", {
      method: "POST",
      body: { email, code, name: "CLI" },
    });
    expect(exchange.status).toBe(200);
    expect(exchange.body.key).toMatch(/^pp_/);
    expect(exchange.body.accountCreated).toBe(true);
    expect(exchange.body.token).toBeUndefined();
    const schema = await api("/api/schema", { token: exchange.body.key });
    expect(schema.status).toBe(200);
  });
});

describe("API keys", () => {
  it("creates, lists newest first, and revokes", async () => {
    const { token } = await signIn();
    const first = await createApiKey(token, "first");
    await createApiKey(token, "second");
    const listed = await api("/api/api-keys", { token });
    expect(listed.body.apiKeys.map((key: any) => key.name)).toEqual([
      "second",
      "first",
    ]);
    expect(JSON.stringify(listed.body)).not.toContain(first);
    const id = listed.body.apiKeys[1].id;
    expect(
      (await api(`/api/api-keys/${id}`, { method: "DELETE", token })).status,
    ).toBe(200);
    expect((await api("/api/schema", { token: first })).status).toBe(401);
    expect(
      (await api(`/api/api-keys/${id}`, { method: "DELETE", token })).status,
    ).toBe(404);
    expect(
      (await api("/api/api-keys/not-a-uuid", { method: "DELETE", token }))
        .status,
    ).toBe(404);
  });

  it("stores only a hash of each key", async () => {
    const { token, user } = await signIn();
    const key = await createApiKey(token);
    const row = await env.DB.prepare(
      "select key_hash, hint from api_keys where user_id = ?",
    )
      .bind(user.id)
      .first<{ key_hash: string; hint: string }>();
    expect(row?.key_hash).not.toContain(key.slice(3));
    expect(row?.hint).toMatch(/^pp_.+….{4}$/);
  });

  it("can't manage keys or delete the account", async () => {
    const { token } = await signIn();
    const key = await createApiKey(token);
    expect((await api("/api/api-keys", { token: key })).status).toBe(401);
    expect(
      (
        await api("/api/account", {
          method: "DELETE",
          token: key,
          body: { confirm: "x" },
        })
      ).status,
    ).toBe(401);
  });

  it("rejects bad names", async () => {
    const { token } = await signIn();
    for (const name of ["", "   ", "x".repeat(81), 5]) {
      const result = await api("/api/api-keys", {
        method: "POST",
        token,
        body: { name },
      });
      expect(result.status).toBe(400);
    }
  });
});

describe("account deletion", () => {
  it("needs the email typed, then removes everything the person owns", async () => {
    const owner = await signIn();
    const other = await signIn();
    const key = await createApiKey(owner.token);
    await api("/api/entities/notes", {
      method: "POST",
      token: owner.token,
      body: {
        data: {
          title: "Mine",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      },
    });
    await api("/api/entities/notes", {
      method: "POST",
      token: other.token,
      body: {
        data: {
          title: "Theirs",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      },
    });

    const unconfirmed = await api("/api/account", {
      method: "DELETE",
      token: owner.token,
      body: { confirm: "someone@else.com" },
    });
    expect(unconfirmed.status).toBe(400);

    const deleted = await api("/api/account", {
      method: "DELETE",
      token: owner.token,
      body: { confirm: owner.email.toUpperCase() },
    });
    expect(deleted.status).toBe(200);
    expect((await api("/api/session", { token: owner.token })).status).toBe(
      401,
    );
    expect((await api("/api/schema", { token: key })).status).toBe(401);
    for (const table of ["users", "sessions", "api_keys"]) {
      const column = table === "users" ? "id" : "user_id";
      const row = await env.DB.prepare(
        `select count(*) as n from ${table} where ${column} = ?`,
      )
        .bind(owner.user.id)
        .first<{ n: number }>();
      expect(row?.n).toBe(0);
    }

    // Someone else's data is untouched.
    const theirs = await api("/api/entities/notes", { token: other.token });
    expect(theirs.body.records.map((record: any) => record.title)).toEqual([
      "Theirs",
    ]);

    // The address can sign up again, as a new, empty account.
    const again = await signIn(owner.email);
    expect(again.user.id).not.toBe(owner.user.id);
    const fresh = await api("/api/entities/notes", { token: again.token });
    expect(fresh.body.records).toEqual([]);
  });
});
