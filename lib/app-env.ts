import "server-only";

/**
 * Where the web app finds its backend: the superpaper-api Worker
 * (workers/api). Next.js forwards /api, /mcp, /oauth/* and /.well-known/* to
 * it (next.config.ts), so the browser talks to one origin; only the sync
 * socket goes to the Worker directly, since rewrites can't carry WebSockets.
 */
export function apiOrigin(): string | undefined {
  const value = process.env.API_ORIGIN?.trim();
  return value ? value.replace(/\/+$/, "") : undefined;
}

export function isConfigured(): boolean {
  return Boolean(apiOrigin());
}

/** The browser's sync socket URL. */
export function syncURL(): string {
  const origin = apiOrigin();
  if (!origin) throw new Error("Set API_ORIGIN to the superpaper-api Worker.");
  return `${origin.replace(/^http/, "ws")}/sync`;
}
