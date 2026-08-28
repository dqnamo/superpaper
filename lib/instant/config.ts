export const DEFAULT_INSTANT_API_URI = "https://api.instantdb.com";
export const DEFAULT_INSTANT_WEBSOCKET_URI =
  "wss://api.instantdb.com/runtime/session";

/**
 * Keep these environment reads statically analyzable so Next.js can inline the
 * public values into browser bundles.
 */
export function browserInstantConfig() {
  return {
    apiURI: process.env.NEXT_PUBLIC_INSTANT_API_URI || DEFAULT_INSTANT_API_URI,
    websocketURI:
      process.env.NEXT_PUBLIC_INSTANT_WEBSOCKET_URI ||
      DEFAULT_INSTANT_WEBSOCKET_URI,
  };
}
