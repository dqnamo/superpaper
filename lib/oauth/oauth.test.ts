import { describe, expect, it } from "vitest";
import {
  describeRedirectTarget,
  isScopeSubset,
  parseScopes,
  pkceChallenge,
  validateRedirectUri,
  verifyPkce,
} from "./core";
import {
  isAccessTokenActive,
  isAuthorizationCodeInactive,
  isRefreshReuse,
  requireScope,
} from "./token-state";

describe("OAuth 2.1 rules", () => {
  it("requires exact PKCE S256 verification", () => {
    const verifier = "a".repeat(64);
    expect(verifyPkce(verifier, pkceChallenge(verifier))).toBe(true);
    expect(
      verifyPkce(`${verifier.slice(0, -1)}b`, pkceChallenge(verifier)),
    ).toBe(false);
    expect(verifyPkce("short", pkceChallenge("short"))).toBe(false);
  });

  it("accepts HTTPS, loopback, and custom app redirects", () => {
    expect(validateRedirectUri("https://agent.example/callback")).toBe(
      "https://agent.example/callback",
    );
    expect(validateRedirectUri("http://127.0.0.1:49152/callback")).toContain(
      "127.0.0.1",
    );
    expect(
      validateRedirectUri("cursor://anysphere.cursor-mcp/oauth/callback"),
    ).toBe("cursor://anysphere.cursor-mcp/oauth/callback");
    expect(validateRedirectUri("vscode://example/oauth/callback")).toBe(
      "vscode://example/oauth/callback",
    );
    expect(validateRedirectUri("com.example.app:/oauth/callback")).toBe(
      "com.example.app:/oauth/callback",
    );
    expect(() =>
      validateRedirectUri("http://agent.example/callback"),
    ).toThrow();
    expect(() =>
      validateRedirectUri("https://agent.example/callback#fragment"),
    ).toThrow();
  });

  it("names where an approved code will be sent", () => {
    expect(
      describeRedirectTarget("https://claude.ai/api/mcp/auth_callback"),
    ).toEqual({ kind: "web", host: "claude.ai" });
    expect(
      describeRedirectTarget("https://agent.example:8443/callback"),
    ).toEqual({ kind: "web", host: "agent.example:8443" });
    // Lookalike Unicode hosts are shown as punycode, not as the spoofed name.
    expect(describeRedirectTarget("https://аpple.com/callback")).toEqual({
      kind: "web",
      host: "xn--pple-43d.com",
    });
    expect(describeRedirectTarget("http://127.0.0.1:49152/callback")).toEqual({
      kind: "loopback",
      host: "127.0.0.1:49152",
    });
    expect(describeRedirectTarget("https://localhost/callback")).toEqual({
      kind: "loopback",
      host: "localhost",
    });
    expect(
      describeRedirectTarget("cursor://anysphere.cursor-mcp/oauth/callback"),
    ).toEqual({ kind: "app", scheme: "cursor" });
    expect(describeRedirectTarget("com.example.app:/oauth/callback")).toEqual({
      kind: "app",
      scheme: "com.example.app",
    });
  });

  it("rejects dangerous and non-callback schemes", () => {
    for (const redirectUri of [
      "javascript:alert(document.cookie)",
      "data:text/html,callback",
      "file:///tmp/callback",
      "blob:https://agent.example/callback",
      "mailto:agent@example.com",
      "ftp://agent.example/callback",
    ]) {
      expect(() => validateRedirectUri(redirectUri)).toThrow();
    }
  });

  it("enforces supported and granted scopes", () => {
    expect(parseScopes("schema:read data:write")).toEqual([
      "schema:read",
      "data:write",
    ]);
    expect(isScopeSubset(["schema:read"], ["schema:read", "data:read"])).toBe(
      true,
    );
    expect(() => parseScopes("admin:all")).toThrow();
    expect(() => requireScope(["data:read"], "data:write")).toThrow(
      /data:write/,
    );
  });

  it("treats a rotated refresh token as family reuse", () => {
    expect(isRefreshReuse({ rotatedAt: new Date() })).toBe(true);
    expect(isRefreshReuse({ revokedAt: new Date() })).toBe(true);
    expect(isRefreshReuse({})).toBe(false);
  });

  it("rejects reused or expired authorization codes", () => {
    expect(isAuthorizationCodeInactive({ expiresAt: Date.now() + 1_000 })).toBe(
      false,
    );
    expect(
      isAuthorizationCodeInactive({
        expiresAt: Date.now() + 1_000,
        consumedAt: new Date(),
      }),
    ).toBe(true);
    expect(isAuthorizationCodeInactive({ expiresAt: Date.now() - 1 })).toBe(
      true,
    );
  });

  it("binds active access tokens to their audience and revocation state", () => {
    const token = {
      expiresAt: Date.now() + 1_000,
      resource: "https://superpaper.example/mcp",
    };
    expect(isAccessTokenActive(token, token.resource)).toBe(true);
    expect(isAccessTokenActive(token, "https://other.example/mcp")).toBe(false);
    expect(
      isAccessTokenActive({ ...token, revokedAt: new Date() }, token.resource),
    ).toBe(false);
    expect(
      isAccessTokenActive(
        { ...token, expiresAt: Date.now() - 1 },
        token.resource,
      ),
    ).toBe(false);
  });
});
