import { describe, expect, it } from "vitest";
import {
  apiKeyHint,
  formatApiKey,
  isSuperpaperApiKey,
  SUPERPAPER_API_KEY_SCOPES,
} from "./core";

describe("Superpaper API keys", () => {
  it("formats recognizable pp_ credentials without exposing the full key in hints", () => {
    const key = formatApiKey("a".repeat(43));
    expect(key).toBe(`pp_${"a".repeat(43)}`);
    expect(isSuperpaperApiKey(key)).toBe(true);
    expect(isSuperpaperApiKey("pp_too-short")).toBe(false);

    const hint = apiKeyHint(key);
    expect(hint).toBe("pp_aaaaaaaa…aaaa");
    expect(hint).not.toBe(key);
  });

  it("grants every current MCP scope", () => {
    expect(SUPERPAPER_API_KEY_SCOPES).toEqual([
      "schema:read",
      "schema:write",
      "data:read",
      "data:write",
    ]);
  });
});
