import { describe, expect, it } from "vitest";
import { normalizeHeadlessEmail, normalizeMagicCode } from "./headless-auth";

describe("headless API-key authentication input", () => {
  it("normalizes a mailbox address", () => {
    expect(normalizeHeadlessEmail("  Person@Example.COM ")).toBe(
      "person@example.com",
    );
    expect(() => normalizeHeadlessEmail("not-an-email")).toThrow("valid email");
  });

  it("accepts a trimmed magic code and rejects embedded whitespace", () => {
    expect(normalizeMagicCode(" 123456 ")).toBe("123456");
    expect(() => normalizeMagicCode("12 34 56")).toThrow("valid magic code");
    expect(() => normalizeMagicCode(123456)).toThrow("Magic code is required");
  });
});
