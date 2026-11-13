import "server-only";
import { HttpError } from "@/lib/errors";
import { schemaFingerprint } from "@/lib/schema/fingerprint";
import { parseSchemaSpec, type SchemaSpec } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { sql, type Transaction } from "./db";

/**
 * A workspace is one person's schema plus their records. It is created with
 * the starter schema the first time they sign in.
 */
export async function ensureWorkspace(userId: string): Promise<void> {
  const spec = parseSchemaSpec(STARTER_SCHEMA);
  await sql()`
    insert into user_schemas (user_id, spec, fingerprint)
    values (${userId}, ${sql().json(spec as never)}, ${schemaFingerprint(spec)})
    on conflict (user_id) do nothing`;
}

/**
 * Serializes writes to one person's workspace for the rest of `tx`. Uses the
 * same key as the Zero mutators (lib/zero/mutators.ts).
 */
export async function lockWorkspace(tx: Transaction, userId: string) {
  await tx`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
}

export async function getLiveSchema(userId: string): Promise<SchemaSpec> {
  const [row] = await sql()<{ spec: SchemaSpec }[]>`
    select spec from user_schemas where user_id = ${userId}`;
  if (row) return row.spec;
  const [user] = await sql()`select 1 from users where id = ${userId}`;
  if (!user) throw new HttpError(404, "Account not found.");
  await ensureWorkspace(userId);
  return getLiveSchema(userId);
}
