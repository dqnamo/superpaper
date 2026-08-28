import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserInstantConfig,
  DEFAULT_INSTANT_API_URI,
  DEFAULT_INSTANT_WEBSOCKET_URI,
} from "./config";

describe("browserInstantConfig", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to Instant Cloud", () => {
    vi.stubEnv("NEXT_PUBLIC_INSTANT_API_URI", "");
    vi.stubEnv("NEXT_PUBLIC_INSTANT_WEBSOCKET_URI", "");

    expect(browserInstantConfig()).toEqual({
      apiURI: DEFAULT_INSTANT_API_URI,
      websocketURI: DEFAULT_INSTANT_WEBSOCKET_URI,
    });
  });

  it("uses the configured self-hosted endpoints", () => {
    vi.stubEnv("NEXT_PUBLIC_INSTANT_API_URI", "https://db-api.example.com");
    vi.stubEnv(
      "NEXT_PUBLIC_INSTANT_WEBSOCKET_URI",
      "wss://db-api.example.com/runtime/session",
    );

    expect(browserInstantConfig()).toEqual({
      apiURI: "https://db-api.example.com",
      websocketURI: "wss://db-api.example.com/runtime/session",
    });
  });
});
