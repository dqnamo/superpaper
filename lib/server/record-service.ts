import "server-only";
import { id } from "@superlayer/admin";
import {
  assertSortable,
  combineClauses,
  type FilterSpec,
  FilterValidationError,
  filterClauses,
  filterListSchema,
  type SortSpec,
} from "@/lib/schema/filters";
import type { EntitySpec, FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { findEntity } from "@/lib/schema/spec";
import { HttpError } from "./control";
import { getLiveSchema } from "./schema-service";
import { tenantDb } from "./tenant";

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

function validateValue(field: FieldSpec, value: unknown): unknown {
  if (value === undefined || value === null || value === "") {
    if (field.optional) return undefined;
    throw new HttpError(400, `${field.name} is required.`);
  }
  switch (field.type) {
    case "string":
      if (typeof value !== "string")
        throw new HttpError(400, `${field.name} must be text.`);
      return value;
    case "number": {
      const parsed = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(parsed))
        throw new HttpError(400, `${field.name} must be a number.`);
      return parsed;
    }
    case "boolean":
      if (typeof value !== "boolean")
        throw new HttpError(400, `${field.name} must be true or false.`);
      return value;
    case "date": {
      const parsed = value instanceof Date ? value : new Date(String(value));
      if (Number.isNaN(parsed.getTime()))
        throw new HttpError(400, `${field.name} must be a date.`);
      return parsed;
    }
    case "json":
      return value;
  }
}

function validatePayload(
  entity: EntitySpec,
  input: unknown,
  partial: boolean,
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "Record data must be an object.");
  }
  const source = input as Record<string, unknown>;
  const knownFields = new Set(entity.fields.map((field) => field.name));
  for (const key of Object.keys(source)) {
    if (!knownFields.has(key))
      throw new HttpError(400, `Unknown field: ${key}`);
  }
  const output: Record<string, unknown> = {};
  for (const field of entity.fields) {
    if (partial && !(field.name in source)) continue;
    const value = validateValue(field, source[field.name]);
    if (value !== undefined) output[field.name] = value;
  }
  return output;
}

function filterWhere(
  entity: EntitySpec,
  input: unknown,
): Record<string, unknown> | undefined {
  const filters = filterListSchema.parse(input ?? []) as FilterSpec[];
  if (!filters.length) return;
  return asHttpError(() => combineClauses(filterClauses(entity, filters)));
}

async function context(userId: string, entityName: string) {
  const schema = await getLiveSchema(userId);
  return {
    schema,
    entity: findEntity(schema, entityName),
    db: await tenantDb(userId),
  };
}

export async function listRecords(
  userId: string,
  entityName: string,
  options: ListRecordsOptions = {},
) {
  const { schema, entity, db } = await context(userId, entityName);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 100));
  const offset = Math.max(0, options.offset ?? 0);
  const queryOptions: Record<string, unknown> = {
    limit,
    offset,
  };
  const where = filterWhere(entity, options.filters);
  if (where) queryOptions.where = where;
  if (options.sort) {
    const sort = options.sort;
    asHttpError(() => assertSortable(entity, sort));
    queryOptions.order = { [sort.field]: sort.direction };
  } else {
    queryOptions.order = { serverCreatedAt: "desc" };
  }
  const relationQueries = Object.fromEntries(
    schema.links.flatMap((link) => {
      if (link.forward.entity === entityName) return [[link.forward.label, {}]];
      if (link.reverse.entity === entityName) return [[link.reverse.label, {}]];
      return [];
    }),
  );
  const result = await db.query({
    [entityName]: { $: queryOptions, ...relationQueries },
  });
  return {
    records: (result as Record<string, unknown[]>)[entityName] ?? [],
    limit,
    offset,
  };
}

export async function createRecord(
  userId: string,
  entityName: string,
  data: unknown,
) {
  const { entity, db } = await context(userId, entityName);
  const recordId = id();
  await db.transact(
    db.tx[entityName][recordId].update(validatePayload(entity, data, false)),
  );
  return { id: recordId };
}

export async function updateRecord(
  userId: string,
  entityName: string,
  recordId: string,
  data: unknown,
) {
  const { entity, db } = await context(userId, entityName);
  await db.transact(
    db.tx[entityName][recordId].update(validatePayload(entity, data, true)),
  );
  return { id: recordId };
}

export async function deleteRecord(
  userId: string,
  entityName: string,
  recordId: string,
) {
  const { db } = await context(userId, entityName);
  await db.transact(db.tx[entityName][recordId].delete());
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
  const relation = schema.links.find(
    (link) =>
      (link.forward.entity === entityName && link.forward.label === label) ||
      (link.reverse.entity === entityName && link.reverse.label === label),
  );
  if (!relation)
    throw new HttpError(400, `Unknown relation: ${entityName}.${label}`);
  const db = await tenantDb(userId);
  const payload = { [label]: targetIds };
  const transaction = unlink
    ? db.tx[entityName][recordId].unlink(payload)
    : db.tx[entityName][recordId].link(payload);
  await db.transact(transaction);
  return { id: recordId };
}
