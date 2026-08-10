import { createHash } from "node:crypto";

export const OAUTH_SCOPES = [
  "schema:read",
  "schema:write",
  "data:read",
  "data:write",
] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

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
  if (
    uri.hash ||
    (uri.protocol !== "https:" && !(uri.protocol === "http:" && loopback))
  ) {
    throw new Error(
      "Redirect URIs must use HTTPS, except for loopback HTTP callbacks.",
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
