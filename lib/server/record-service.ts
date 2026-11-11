import "server-only";
import { newId } from "@/lib/data/ids";
import { type QueryObject, relation, requireEntity } from "@/lib/data/query";
import type { TransactionOperation } from "@/lib/data/spec";
import { prepareOperations, validatePayload } from "@/lib/data/transaction";
import {
  assertSortable,
  combineClauses,
  type FilterSpec,
  FilterValidationError,
  filterClauses,
  filterListSchema,
  type SortSpec,
} from "@/lib/schema/filters";
import type { EntitySpec, SchemaSpec } from "@/lib/schema/spec";
import { HttpError } from "./control";
import { applyPrepared, runQuery } from "./data-service";
import { getLiveSchema } from "./schema-service";

export type ListRecordsOptions = {
  limit?: number;
  offset?: number;
  sort?: SortSpec;
  filters?: unknown;
};

/** Filter and sort problems are caller mistakes, not server faults. */
function asHttpError<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof FilterValidationError) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }
}

function filterWhere(
  entity: EntitySpec,
  input: unknown,
): Record<string, unknown> | undefined {
  const filters = filterListSchema.parse(input ?? []) as FilterSpec[];
  if (!filters.length) return;
  return asHttpError(() => combineClauses(filterClauses(entity, filters)));
}

function relationQueries(schema: SchemaSpec, entityName: string) {
  return Object.fromEntries(
    schema.links.flatMap((link) => {
      const labels: [string, QueryObject][] = [];
      if (link.forward.entity === entityName)
        labels.push([link.forward.label, {}]);
      if (link.reverse.entity === entityName)
        labels.push([link.reverse.label, {}]);
      return labels;
    }),
  );
}

export async function listRecords(
  userId: string,
  entityName: string,
  options: ListRecordsOptions = {},
) {
  const schema = await getLiveSchema(userId);
  const entity = requireEntity(schema, entityName);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const offset = Math.max(0, options.offset ?? 0);
  const queryOptions: QueryObject = { limit, offset };
  const where = filterWhere(entity, options.filters);
  if (where) queryOptions.where = where;
  if (options.sort) {
    const sort = options.sort;
    asHttpError(() => assertSortable(entity, sort));
    queryOptions.order = { [sort.field]: sort.direction };
  } else {
    queryOptions.order = { serverCreatedAt: "desc" };
  }
  const result = await runQuery(userId, schema, {
    [entityName]: { $: queryOptions, ...relationQueries(schema, entityName) },
  });
  return { records: result[entityName] ?? [], limit, offset };
}

async function write(
  userId: string,
  operations: TransactionOperation[],
): Promise<void> {
  const schema = await getLiveSchema(userId);
  const prepared = prepareOperations(schema, operations);
  await applyPrepared(userId, prepared.operations);
}

export async function createRecord(
  userId: string,
  entityName: string,
  data: unknown,
) {
  const schema = await getLiveSchema(userId);
  const entity = requireEntity(schema, entityName);
  const recordId = newId();
  await write(userId, [
    {
      action: "create",
      entity: entityName,
      id: recordId,
      data: validatePayload(entity, data, false),
    },
  ]);
  return { id: recordId };
}

export async function updateRecord(
  userId: string,
  entityName: string,
  recordId: string,
  data: unknown,
) {
  const schema = await getLiveSchema(userId);
  const entity = requireEntity(schema, entityName);
  await write(userId, [
    {
      action: "update",
      entity: entityName,
      id: recordId,
      data: validatePayload(entity, data, true),
    },
  ]);
  return { id: recordId };
}

export async function deleteRecord(
  userId: string,
  entityName: string,
  recordId: string,
) {
  await write(userId, [{ action: "delete", entity: entityName, id: recordId }]);
  return { id: recordId, deleted: true };
}

export async function linkRecords(
  userId: string,
  schema: SchemaSpec,
  entityName: string,
  recordId: string,
  label: string,
  targetIds: string | string[],
  unlink = false,
) {
  if (!relation(schema, entityName, label))
    throw new HttpError(400, `Unknown relation: ${entityName}.${label}`);
  await write(userId, [
    {
      action: unlink ? "unlink" : "link",
      entity: entityName,
      id: recordId,
      label,
      targetIds,
    },
  ]);
  return { id: recordId };
}
