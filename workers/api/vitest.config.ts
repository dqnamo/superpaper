import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          APP_ORIGIN: "https://superpaper.test",
          OAUTH_TOKEN_PEPPER: "test-pepper-0123456789",
          ADMIN_SECRET: "test-admin-secret",
          EMAIL_DEV_LOG: "1",
          // Tests read codes from the log, not the Email binding.
          EMAIL_FROM_ADDRESS: "",
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    }),
  ],
  resolve: {
    alias: {
      // The shared lib/ code, exactly as the Next.js app imports it.
      "@/": root,
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
}));
