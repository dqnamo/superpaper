import { fileURLToPath } from "node:url";
import { defineConfig } from "tsdown";

/**
 * The SDK is the web app's own sync engine and query evaluator (lib/), so
 * the package bundles those files in; only React and zod stay external.
 */
const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "browser",
  target: "es2022",
  dts: true,
  alias: { "@": root.replace(/\/$/, "") },
  deps: { neverBundle: ["react", "zod"] },
});
