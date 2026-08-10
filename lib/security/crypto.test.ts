import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, hashToken } from "./crypto";

describe("secret handling", () => {
  it("encrypts tenant admin tokens with authenticated AES-GCM", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const encrypted = encryptSecret("admin-secret", key);
    expect(encrypted).not.toContain("admin-secret");
    expect(decryptSecret(encrypted, key)).toBe("admin-secret");
    expect(() => decryptSecret(`${encrypted.slice(0, -1)}x`, key)).toThrow();
  });

  it("HMAC-hashes tokens with the configured pepper", () => {
    expect(hashToken("token", "pepper-one")).toBe(
      hashToken("token", "pepper-one"),
    );
    expect(hashToken("token", "pepper-one")).not.toBe(
      hashToken("token", "pepper-two"),
    );
  });
});
