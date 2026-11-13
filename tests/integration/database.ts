/**
 * Gives an integration test file its own freshly migrated Postgres database.
 *
 * Point TEST_DATABASE_URL at any Postgres you may create databases on, for
 * example the local Docker one from the README:
 *   TEST_DATABASE_URL=postgres://postgres:pass@localhost:5432/postgres
 * Tests are skipped when it is unset.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export async function createTestDatabase(): Promise<{
  url: string;
  drop: () => Promise<void>;
}> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is not set.");
  const name = `superpaper_test_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(testDatabaseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(testDatabaseUrl);
  url.pathname = `/${name}`;
  execFileSync("node", ["scripts/migrate.mjs"], {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: "ignore",
  });
  return {
    url: url.toString(),
    drop: async () => {
      const globalSql = (globalThis as { superpaperSql?: postgres.Sql })
        .superpaperSql;
      await globalSql?.end({ timeout: 1 });
      (globalThis as { superpaperSql?: unknown }).superpaperSql = undefined;
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}

/** Sets the server environment for a test run against `url`. */
export function useTestEnv(url: string) {
  process.env.DATABASE_URL = url;
  process.env.NEXT_PUBLIC_ZERO_CACHE_URL ??= "http://localhost:4848";
  process.env.OAUTH_TOKEN_PEPPER ??= "test-pepper-test-pepper-test-pepper";
  process.env.APP_ORIGIN ??= "http://localhost:3000";
}
