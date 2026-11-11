import "server-only";
import postgres from "postgres";
import { getServerEnv } from "./env";

type Sql = postgres.Sql<Record<string, unknown>>;

const globalForDb = globalThis as unknown as { superpaperSql?: Sql };

/**
 * The shared Postgres pool. Use the pooled PlanetScale URL here; only
 * zero-cache needs the direct connection.
 *
 * Kept on globalThis so Next.js hot reloads in development reuse one pool.
 */
export function sql(): Sql {
  if (!globalForDb.superpaperSql) {
    globalForDb.superpaperSql = postgres(getServerEnv().DATABASE_URL, {
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
      onnotice: () => {},
      // PlanetScale's pooler runs in transaction mode, which cannot keep
      // server-side prepared statements between transactions.
      prepare: false,
    });
  }
  return globalForDb.superpaperSql;
}

export type Transaction = postgres.TransactionSql<Record<string, unknown>>;

/** Runs `run` in a transaction and returns its result. */
export function transaction<T>(run: (tx: Transaction) => Promise<T>) {
  return sql().begin(run) as Promise<T>;
}
