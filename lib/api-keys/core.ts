export const PROJECTPAPER_API_KEY_PREFIX = "pp_";

export const PROJECTPAPER_API_KEY_SCOPES = [
  "schema:read",
  "schema:write",
  "data:read",
  "data:write",
] as const;

export function formatApiKey(secret: string): string {
  return `${PROJECTPAPER_API_KEY_PREFIX}${secret}`;
}

export function isProjectpaperApiKey(value: string): boolean {
  return /^pp_[A-Za-z0-9_-]{43}$/.test(value);
}

export function apiKeyHint(value: string): string {
  if (!isProjectpaperApiKey(value)) {
    throw new Error("Invalid Projectpaper API key.");
  }
  return `${value.slice(0, 11)}…${value.slice(-4)}`;
}
