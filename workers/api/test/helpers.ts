import { exports } from "cloudflare:workers";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { vi } from "vitest";

export const ORIGIN = "https://superpaper.test";

/** Calls the Worker as the web app would, through its own fetch handler. */
export async function api<T = any>(
  path: string,
  init: Omit<RequestInit, "body"> & { token?: string; body?: any } = {},
): Promise<{ status: number; body: T; response: Response }> {
  const { token, body, headers, ...rest } = init;
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      ...rest,
      headers: {
        ...(body !== undefined && !(body instanceof FormData)
          ? { "content-type": "application/json" }
          : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body:
        body === undefined || body instanceof FormData
          ? body
          : JSON.stringify(body),
    }),
  );
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    // Not JSON.
  }
  return { status: response.status, body: parsed as T, response };
}

/** Requests a sign-in code and reads it from the dev log. */
export async function requestCode(email: string): Promise<string> {
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  try {
    const result = await api("/api/auth/code", {
      method: "POST",
      body: { email },
    });
    if (result.status !== 200) throw new Error(JSON.stringify(result.body));
    const line = log.mock.calls
      .map((call) => String(call[0]))
      .reverse()
      .find((text) => text.includes(email.toLowerCase()));
    const code = line?.match(/(\d{6})$/)?.[1];
    if (!code) throw new Error("No sign-in code was logged.");
    return code;
  } finally {
    log.mockRestore();
  }
}

/** Signs a new (or existing) person in through the real code flow. */
export async function signIn(email = `${crypto.randomUUID()}@example.com`) {
  const code = await requestCode(email);
  const { status, body } = await api<{
    token: string;
    user: { id: string; email: string };
  }>("/api/auth/verify", { method: "POST", body: { email, code } });
  if (status !== 200) throw new Error(JSON.stringify(body));
  return { ...body, email };
}

export async function createApiKey(token: string, name = "test") {
  const { body } = await api<{ key: string }>("/api/api-keys", {
    method: "POST",
    token,
    body: { name },
  });
  return body.key;
}

export async function connectMcp(token: string) {
  const client = new Client({ name: "superpaper-test", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      authProvider: { token: async () => token },
      fetch: (url, init) => exports.default.fetch(new Request(url, init)),
    }),
  );
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { type: string; text: string }[])[0]
        ?.text;
      if (result.isError) throw new Error(text);
      return JSON.parse(text) as any;
    },
  };
}

export const NOW = "2026-11-29T12:00:00.000Z";

export function note(title: string, ref?: string) {
  return {
    action: "create",
    entity: "notes",
    ...(ref ? { ref } : {}),
    data: { title, createdAt: NOW, updatedAt: NOW },
  };
}
