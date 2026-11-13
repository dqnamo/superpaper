import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendSignInCodeEmail } from "./email";

const base = {
  DATABASE_URL: "postgres://x",
  NEXT_PUBLIC_ZERO_CACHE_URL: "http://localhost:4848",
  OAUTH_TOKEN_PEPPER: "pepper-pepper-pepper",
  APP_ORIGIN: "http://localhost:3000",
};

describe("sign-in email", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchMock.mockReset();
  });

  function env(values: Record<string, string>) {
    for (const [key, value] of Object.entries({ ...base, ...values })) {
      vi.stubEnv(key, value);
    }
  }

  it("prefers the email Worker", async () => {
    env({
      EMAIL_WORKER_URL: "https://superpaper-email.example.workers.dev",
      EMAIL_WORKER_SECRET: "worker-secret-worker-secret",
      CLOUDFLARE_ACCOUNT_ID: "acct",
      CLOUDFLARE_EMAIL_API_TOKEN: "ignored",
    });
    await sendSignInCodeEmail("person@example.com", "123456");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://superpaper-email.example.workers.dev");
    expect(init.headers.authorization).toBe(
      "Bearer worker-secret-worker-secret",
    );
    expect(JSON.parse(init.body)).toMatchObject({
      to: "person@example.com",
      subject: "Your Superpaper code: 123456",
    });
  });

  it("sends through Cloudflare Email Sending when configured", async () => {
    env({
      CLOUDFLARE_ACCOUNT_ID: "acct",
      CLOUDFLARE_EMAIL_API_TOKEN: "cf-token",
      RESEND_API_KEY: "ignored",
      EMAIL_FROM: "Superpaper <login@mail.example.com>",
    });
    await sendSignInCodeEmail("person@example.com", "123456");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct/email/sending/send",
    );
    expect(init.headers.authorization).toBe("Bearer cf-token");
    expect(JSON.parse(init.body)).toMatchObject({
      from: { name: "Superpaper", address: "login@mail.example.com" },
      to: ["person@example.com"],
      subject: "Your Superpaper code: 123456",
    });
  });

  it("falls back to Resend", async () => {
    env({ RESEND_API_KEY: "re-key", EMAIL_FROM: "login@example.com" });
    await sendSignInCodeEmail("person@example.com", "123456");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.resend.com/emails");
  });

  it("fails without leaking provider details", async () => {
    env({
      CLOUDFLARE_ACCOUNT_ID: "acct",
      CLOUDFLARE_EMAIL_API_TOKEN: "cf-token",
      EMAIL_FROM: "login@mail.example.com",
    });
    fetchMock.mockResolvedValue(new Response("nope", { status: 403 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      sendSignInCodeEmail("person@example.com", "123456"),
    ).rejects.toThrow("Could not send the sign-in email");
  });

  it("logs the code in development when no provider is set", async () => {
    env({ NODE_ENV: "development" });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await sendSignInCodeEmail("person@example.com", "123456");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(info.mock.calls[0][0]).toContain("123456");
  });
});
