import "server-only";
import {
  createDataset,
  evaluateQuery,
  queryFootprint,
  type StoredLink,
  type StoredRecord,
} from "@/lib/data/engine";
import {
  MAX_RESPONSE_BYTES,
  normalizeDataQuery,
  type QueryObject,
} from "@/lib/data/query";
import {
  applyOperations,
  type PreparedOperation,
  prepareDataTransaction,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import type { SchemaSpec } from "@/lib/schema/spec";
import { readSchema, zeroRecordStore } from "@/lib/zero/mutators";
import { sql } from "./db";
import { getLiveSchema } from "./schema-service";
import { zeroDb } from "./zero";

export { normalizeDataQuery };

/** Loads the rows a query can reach and runs it with the shared evaluator. */
export async function runQuery(
  userId: string,
  schema: SchemaSpec,
  query: QueryObject,
) {
  const { entities, links } = queryFootprint(schema, query);
  const [records, linkRows] = await Promise.all([
    sql()<StoredRecord[]>`
      select id, entity, data,
             (extract(epoch from created_at) * 1000)::float8 as "createdAt"
      from records
      where user_id = ${userId} and entity = any(${[...entities]})`,
    links.size === 0
      ? Promise.resolve([] as StoredLink[])
      : sql()<StoredLink[]>`
          select link, source_id as "sourceId", target_id as "targetId"
          from record_links
          where user_id = ${userId} and link = any(${[...links]})`,
  ]);
  return evaluateQuery(schema, createDataset(records, linkRows), query);
}

export async function queryData(userId: string, input: unknown) {
  const schema = await getLiveSchema(userId);
  let query: QueryObject;
  try {
    query = normalizeDataQuery(schema, input);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid query.",
    );
  }
  const data = await runQuery(userId, schema, query);
  if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
    throw new HttpError(
      413,
      "Query result is too large. Use fields, filters, or a smaller limit.",
    );
  }
  return { data };
}

/**
 * Applies already-validated operations in one Postgres transaction, using
 * the same record logic as the browser's `transact` mutator.
 */
export async function applyPrepared(
  userId: string,
  operations: PreparedOperation[],
) {
  return zeroDb().transaction(async (tx) => {
    await tx.dbTransaction.query(
      "select pg_advisory_xact_lock(hashtextextended($1, 0))",
      [userId],
    );
    const schema = await readSchema(tx, userId);
    return applyOperations(schema, zeroRecordStore(tx, userId), operations);
  });
}

export async function transactData(userId: string, rawInput: unknown) {
  const schema = await getLiveSchema(userId);
  let prepared: ReturnType<typeof prepareDataTransaction>;
  try {
    prepared = prepareDataTransaction(schema, rawInput);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid transaction.",
    );
  }
  const results = prepared.operations.map(({ operation, id }, index) => ({
    index,
    action: operation.action,
    entity: operation.entity,
    id,
  }));
  if (prepared.dryRun) {
    return { committed: false, dryRun: true, refs: prepared.refs, results };
  }
  await applyPrepared(userId, prepared.operations);
  return { committed: true, refs: prepared.refs, results };
}
