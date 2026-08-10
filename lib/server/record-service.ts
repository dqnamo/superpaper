import "server-only";
import { id } from "@instantdb/admin";
import { z } from "zod";
import type { EntitySpec, FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { findEntity } from "@/lib/schema/spec";
import { HttpError } from "./control";
import { getLiveSchema } from "./schema-service";
import { tenantDb } from "./tenant";

const filterSchema = z.array(
  z.object({
    field: z.string(),
    operator: z.enum(["eq", "not", "like", "gt", "gte", "lt", "lte", "in"]),
    value: z.unknown(),
  }),
);

export type ListRecordsOptions = {
  limit?: number;
  offset?: number;
  sort?: { field: string; direction: "asc" | "desc" };
  filters?: unknown;
};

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
  const filters = filterSchema.parse(input ?? []);
  if (!filters.length) return;
  const fields = new Map(entity.fields.map((field) => [field.name, field]));
  const clauses = filters.map((filter) => {
    const field = fields.get(filter.field);
    if (!field)
      throw new HttpError(400, `Unknown filter field: ${filter.field}`);
    if (!field.indexed && filter.operator !== "eq") {
      throw new HttpError(
        400,
        `${filter.field} must be indexed for this filter.`,
      );
    }
    if (filter.operator === "eq") return { [filter.field]: filter.value };
    return { [filter.field]: { [`$${filter.operator}`]: filter.value } };
  });
  return clauses.length === 1 ? clauses[0] : { and: clauses };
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
    const field = entity.fields.find(
      (candidate) => candidate.name === options.sort?.field,
    );
    if (!field?.indexed)
      throw new HttpError(400, "Sorting requires an indexed field.");
    queryOptions.order = { [field.name]: options.sort.direction };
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
