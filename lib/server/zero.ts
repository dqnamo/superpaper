import "server-only";
import { zeroPostgresJS } from "@rocicorp/zero/server/adapters/postgresjs";
import { schema } from "@/lib/zero/schema";
import { sql } from "./db";

let database: ReturnType<typeof makeDatabase> | undefined;

function makeDatabase() {
  return zeroPostgresJS(schema, sql());
}

/**
 * Zero's server-side database. Mutators run here when zero-cache pushes them,
 * and MCP/API writes run the same record logic through it.
 */
export function zeroDb() {
  database ??= makeDatabase();
  return database;
}
