import { createHash } from "node:crypto";

export const OAUTH_SCOPES = [
  "schema:read",
  "schema:write",
  "data:read",
  "data:write",
] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

const BLOCKED_REDIRECT_PROTOCOLS = new Set([
  "about:",
  "blob:",
  "data:",
  "file:",
  "ftp:",
  "javascript:",
  "mailto:",
  "sms:",
  "tel:",
  "vbscript:",
  "ws:",
  "wss:",
]);

export function parseScopes(
  input?: string | null,
  fallback: OAuthScope[] = ["schema:read", "data:read"],
): OAuthScope[] {
  if (!input?.trim()) return fallback;
  const requested = [...new Set(input.trim().split(/\s+/))];
  for (const scope of requested) {
    if (!OAUTH_SCOPES.includes(scope as OAuthScope))
      throw new Error(`Unsupported scope: ${scope}`);
  }
  return requested as OAuthScope[];
}

export function isScopeSubset(
  requested: OAuthScope[],
  granted: OAuthScope[],
): boolean {
  return requested.every((scope) => granted.includes(scope));
}

export function validateRedirectUri(input: string): string {
  const uri = new URL(input);
  const loopback =
    uri.hostname === "127.0.0.1" ||
    uri.hostname === "[::1]" ||
    uri.hostname === "localhost";
  const secureWeb = uri.protocol === "https:";
  const loopbackHttp = uri.protocol === "http:" && loopback;
  const customAppScheme =
    uri.protocol !== "http:" &&
    uri.protocol !== "https:" &&
    !BLOCKED_REDIRECT_PROTOCOLS.has(uri.protocol);
  if (uri.hash || (!secureWeb && !loopbackHttp && !customAppScheme)) {
    throw new Error(
      "Redirect URIs must use HTTPS, loopback HTTP, or a custom app scheme.",
    );
  }
  return uri.toString();
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  return (
    verifier.length >= 43 &&
    verifier.length <= 128 &&
    pkceChallenge(verifier) === challenge
  );
}
