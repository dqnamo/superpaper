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

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "localhost"
  );
}

export function validateRedirectUri(input: string): string {
  const uri = new URL(input);
  const secureWeb = uri.protocol === "https:";
  const loopbackHttp = uri.protocol === "http:" && isLoopbackHost(uri.hostname);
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

export type RedirectTarget =
  | { kind: "web"; host: string }
  | { kind: "loopback"; host: string }
  | { kind: "app"; scheme: string };

/**
 * Where approving an authorization request sends the code. Anyone can
 * register a client under any name, so this is what the consent screen asks
 * a person to check. Hosts come from the URL parser, so internationalized
 * names show in their punycode form rather than as lookalike characters.
 */
export function describeRedirectTarget(redirectUri: string): RedirectTarget {
  const uri = new URL(redirectUri);
  if (uri.protocol !== "http:" && uri.protocol !== "https:")
    return { kind: "app", scheme: uri.protocol.slice(0, -1) };
  if (isLoopbackHost(uri.hostname)) return { kind: "loopback", host: uri.host };
  return { kind: "web", host: uri.host };
}

/**
 * Whether an approval for this address can be remembered. Only the site at an
 * https address can receive a code sent there. Any program on the computer
 * can listen on a loopback port or claim an app scheme, so those are asked
 * for every time.
 */
export function isRememberableRedirect(redirectUri: string): boolean {
  const uri = new URL(redirectUri);
  return uri.protocol === "https:" && !isLoopbackHost(uri.hostname);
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
