import "server-only";
import { id, type TransactionChunk } from "@instantdb/admin";
import { z } from "zod";
import {
  dataTransactInputSchema,
  type TransactionOperation,
} from "@/lib/data/spec";
import type {
  EntitySpec,
  FieldSpec,
  LinkSpec,
  SchemaSpec,
} from "@/lib/schema/spec";
import { findEntity } from "@/lib/schema/spec";
import { HttpError } from "./control";
import { getLiveSchema } from "./schema-service";
import { tenantDb } from "./tenant";

const DEFAULT_QUERY_LIMIT = 50;
const MAX_QUERY_LIMIT = 100;
const MAX_QUERY_ENTITIES = 5;
const MAX_QUERY_DEPTH = 3;
const MAX_WHERE_CLAUSES = 50;
const MAX_QUERY_BYTES = 50_000;
const MAX_RESPONSE_BYTES = 1_000_000;

type QueryObject = Record<string, unknown>;
type Relation = {
  link: LinkSpec;
  label: string;
  target: string;
  has: "one" | "many";
};

function object(value: unknown, message: string): QueryObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, message);
  }
  return value as QueryObject;
}

function relation(
  schema: SchemaSpec,
  entityName: string,
  label: string,
): Relation | undefined {
  for (const link of schema.links) {
    if (link.forward.entity === entityName && link.forward.label === label) {
      return {
        link,
        label,
        target: link.reverse.entity,
        has: link.forward.has,
      };
    }
    if (link.reverse.entity === entityName && link.reverse.label === label) {
      return {
        link,
        label,
        target: link.forward.entity,
        has: link.reverse.has,
      };
    }
  }
}

function requireEntity(
  schema: SchemaSpec,
  name: string,
  path = name,
): EntitySpec {
  try {
    return findEntity(schema, name);
  } catch {
    throw new HttpError(400, `${path}: unknown entity ${name}.`);
  }
}

function validUuid(value: unknown): value is string {
  return z.string().uuid().safeParse(value).success;
}

function validateTypedValue(
  field: FieldSpec | "id" | "link",
  value: unknown,
  path: string,
) {
  if (value === null) return;
  const type = typeof field === "string" ? "string" : field.type;
  const valid =
    type === "json" ||
    (type === "string" && typeof value === "string") ||
    (type === "number" &&
      typeof value === "number" &&
      Number.isFinite(value)) ||
    (type === "boolean" && typeof value === "boolean") ||
    (type === "date" &&
      ((typeof value === "string" && !Number.isNaN(Date.parse(value))) ||
        (typeof value === "number" && Number.isFinite(value))));
  if (!valid) {
    throw new HttpError(
      400,
      `${path} has the wrong value type (${type} expected).`,
    );
  }
  if ((field === "id" || field === "link") && !validUuid(value)) {
    throw new HttpError(400, `${path} must be a UUID.`);
  }
}

function resolveWhereField(
  schema: SchemaSpec,
  startEntity: EntitySpec,
  key: string,
  path: string,
): { field: FieldSpec | "id" | "link"; indexed: boolean } {
  const parts = key.split(".");
  if (parts.length > MAX_QUERY_DEPTH + 1) {
    throw new HttpError(
      400,
      `${path}: filter paths can cross at most ${MAX_QUERY_DEPTH} relationships.`,
    );
  }
  let entity = startEntity;
  for (const label of parts.slice(0, -1)) {
    const edge = relation(schema, entity.name, label);
    if (!edge)
      throw new HttpError(
        400,
        `${path}: unknown relation ${entity.name}.${label}.`,
      );
    entity = requireEntity(schema, edge.target, path);
  }
  const name = parts.at(-1) ?? "";
  if (name === "id") return { field: "id", indexed: true };
  const field = entity.fields.find((candidate) => candidate.name === name);
  if (field) return { field, indexed: field.indexed };
  if (parts.length === 1 && relation(schema, entity.name, name)) {
    return { field: "link", indexed: true };
  }
  throw new HttpError(400, `${path}: unknown field or relation ${key}.`);
}

function validateWhere(
  schema: SchemaSpec,
  entity: EntitySpec,
  input: unknown,
  path: string,
  state: { clauses: number },
) {
  const where = object(input, `${path} must be an object.`);
  for (const [key, value] of Object.entries(where)) {
    state.clauses += 1;
    if (state.clauses > MAX_WHERE_CLAUSES) {
      throw new HttpError(
        400,
        `A query can contain at most ${MAX_WHERE_CLAUSES} filter clauses.`,
      );
    }
    if (key === "and" || key === "or") {
      if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
        throw new HttpError(400, `${path}.${key} must contain 1–20 clauses.`);
      }
      value.forEach((clause, index) => {
        validateWhere(
          schema,
          entity,
          clause,
          `${path}.${key}[${index}]`,
          state,
        );
      });
      continue;
    }

    const resolved = resolveWhereField(schema, entity, key, `${path}.${key}`);
    if (
      resolved.field !== "id" &&
      resolved.field !== "link" &&
      resolved.field.type === "json"
    ) {
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      validateTypedValue(resolved.field, value, `${path}.${key}`);
      continue;
    }

    const operators = Object.entries(value as QueryObject);
    if (operators.length === 0) {
      throw new HttpError(400, `${path}.${key} must not be empty.`);
    }
    for (const [operator, operand] of operators) {
      const operatorPath = `${path}.${key}.${operator}`;
      if (operator === "$isNull") {
        if (typeof operand !== "boolean")
          throw new HttpError(400, `${operatorPath} must be true or false.`);
        continue;
      }
      if (operator === "$in") {
        if (
          !Array.isArray(operand) ||
          operand.length === 0 ||
          operand.length > 100
        ) {
          throw new HttpError(
            400,
            `${operatorPath} must contain 1–100 values.`,
          );
        }
        operand.forEach((item) => {
          validateTypedValue(resolved.field, item, operatorPath);
        });
        continue;
      }
      if (operator === "$like" || operator === "$ilike") {
        if (
          (resolved.field !== "id" &&
            resolved.field !== "link" &&
            resolved.field.type !== "string") ||
          typeof operand !== "string"
        ) {
          throw new HttpError(
            400,
            `${operatorPath} requires a string field and value.`,
          );
        }
        if (operator === "$ilike" && !resolved.indexed) {
          throw new HttpError(
            400,
            `${operatorPath} requires an indexed field.`,
          );
        }
        continue;
      }
      if (["$gt", "$gte", "$lt", "$lte"].includes(operator)) {
        if (!resolved.indexed) {
          throw new HttpError(
            400,
            `${operatorPath} requires an indexed field.`,
          );
        }
        if (
          resolved.field !== "id" &&
          resolved.field !== "link" &&
          !["string", "number", "date"].includes(resolved.field.type)
        ) {
          throw new HttpError(
            400,
            `${operatorPath} requires a typed comparable field.`,
          );
        }
        validateTypedValue(resolved.field, operand, operatorPath);
        continue;
      }
      if (operator === "$ne") {
        validateTypedValue(resolved.field, operand, operatorPath);
        continue;
      }
      throw new HttpError(
        400,
        `${operatorPath} is not a supported InstantQL operator.`,
      );
    }
  }
}

function normalizeOptions(
  schema: SchemaSpec,
  entity: EntitySpec,
  input: unknown,
  path: string,
  topLevel: boolean,
): QueryObject {
  const options = object(input, `${path} must be an object.`);
  const allowed = new Set(["where", "order", "fields"]);
  if (topLevel) {
    allowed.add("limit");
    allowed.add("offset");
  }
  for (const key of Object.keys(options)) {
    if (!allowed.has(key))
      throw new HttpError(400, `${path}.${key} is not allowed here.`);
  }

  const normalized: QueryObject = { ...options };
  if (options.where !== undefined) {
    validateWhere(schema, entity, options.where, `${path}.where`, {
      clauses: 0,
    });
  }
  if (options.fields !== undefined) {
    if (!Array.isArray(options.fields) || options.fields.length > 50) {
      throw new HttpError(
        400,
        `${path}.fields must be an array of at most 50 names.`,
      );
    }
    const known = new Set(["id", ...entity.fields.map((field) => field.name)]);
    for (const field of options.fields) {
      if (typeof field !== "string" || !known.has(field)) {
        throw new HttpError(400, `${path}.fields contains an unknown field.`);
      }
    }
  }
  if (options.order !== undefined) {
    const order = object(options.order, `${path}.order must be an object.`);
    const entries = Object.entries(order);
    if (entries.length !== 1)
      throw new HttpError(400, `${path}.order must contain one field.`);
    const [fieldName, direction] = entries[0];
    const field = entity.fields.find(
      (candidate) => candidate.name === fieldName,
    );
    if (
      fieldName !== "serverCreatedAt" &&
      (!field?.indexed || field.type === "json")
    ) {
      throw new HttpError(400, `${path}.order requires an indexed field.`);
    }
    if (direction !== "asc" && direction !== "desc") {
      throw new HttpError(400, `${path}.order direction must be asc or desc.`);
    }
  }
  if (topLevel) {
    const limit = options.limit ?? DEFAULT_QUERY_LIMIT;
    if (
      !Number.isInteger(limit) ||
      (limit as number) < 1 ||
      (limit as number) > MAX_QUERY_LIMIT
    ) {
      throw new HttpError(
        400,
        `${path}.limit must be between 1 and ${MAX_QUERY_LIMIT}.`,
      );
    }
    normalized.limit = limit;
    if (
      options.offset !== undefined &&
      (!Number.isInteger(options.offset) ||
        (options.offset as number) < 0 ||
        (options.offset as number) > 100_000)
    ) {
      throw new HttpError(
        400,
        `${path}.offset must be an integer between 0 and 100000.`,
      );
    }
  }
  return normalized;
}

function normalizeEntityQuery(
  schema: SchemaSpec,
  entity: EntitySpec,
  input: unknown,
  path: string,
  depth: number,
): QueryObject {
  if (depth > MAX_QUERY_DEPTH) {
    throw new HttpError(
      400,
      `Queries can nest at most ${MAX_QUERY_DEPTH} relationships deep.`,
    );
  }
  const node = object(input, `${path} must be an object.`);
  const normalized: QueryObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$") {
      normalized.$ = normalizeOptions(
        schema,
        entity,
        value,
        `${path}.$`,
        depth === 0,
      );
      continue;
    }
    const edge = relation(schema, entity.name, key);
    if (!edge)
      throw new HttpError(
        400,
        `${path}.${key} is not a relation on ${entity.name}.`,
      );
    normalized[key] = normalizeEntityQuery(
      schema,
      requireEntity(schema, edge.target, `${path}.${key}`),
      value,
      `${path}.${key}`,
      depth + 1,
    );
  }
  if (depth === 0 && !("$" in normalized)) {
    normalized.$ = { limit: DEFAULT_QUERY_LIMIT };
  }
  return normalized;
}

export function normalizeDataQuery(
  schema: SchemaSpec,
  input: unknown,
): QueryObject {
  const serialized = JSON.stringify(input);
  if (!serialized || serialized.length > MAX_QUERY_BYTES)
    throw new HttpError(400, "Query input is too large or invalid.");
  const query = object(input, "query must be an object.");
  const entries = Object.entries(query);
  if (entries.length === 0 || entries.length > MAX_QUERY_ENTITIES) {
    throw new HttpError(
      400,
      `Query 1–${MAX_QUERY_ENTITIES} top-level entities at a time.`,
    );
  }
  return Object.fromEntries(
    entries.map(([entityName, entityQuery]) => [
      entityName,
      normalizeEntityQuery(
        schema,
        requireEntity(schema, entityName),
        entityQuery,
        entityName,
        0,
      ),
    ]),
  );
}

export async function queryData(userId: string, input: unknown) {
  const schema = await getLiveSchema(userId);
  return queryDataWithDb(schema, await tenantDb(userId), input);
}

export async function queryDataWithDb(
  schema: SchemaSpec,
  db: Awaited<ReturnType<typeof tenantDb>>,
  input: unknown,
) {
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
  const data = (await db.query(query as never)) as unknown as QueryObject;
  if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
    throw new HttpError(
      413,
      "Query result is too large. Use fields, filters, or a smaller limit.",
    );
  }
  return { data };
}

function validateWriteValue(
  field: FieldSpec,
  value: unknown,
  partial: boolean,
): unknown {
  if (value === null) {
    if (partial && field.optional) return null;
    throw new HttpError(400, `${field.name} is required.`);
  }
  if (value === undefined || value === "") {
    if (field.optional) return undefined;
    throw new HttpError(400, `${field.name} is required.`);
  }
  switch (field.type) {
    case "string":
      if (typeof value !== "string")
        throw new HttpError(400, `${field.name} must be text.`);
      return value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value))
        throw new HttpError(400, `${field.name} must be a number.`);
      return value;
    case "boolean":
      if (typeof value !== "boolean")
        throw new HttpError(400, `${field.name} must be true or false.`);
      return value;
    case "date": {
      const parsed =
        typeof value === "number" ? new Date(value) : new Date(String(value));
      if (Number.isNaN(parsed.getTime()))
        throw new HttpError(400, `${field.name} must be a date.`);
      return parsed;
    }
    case "json":
      return value;
  }
}

function validatePayload(entity: EntitySpec, input: unknown, partial: boolean) {
  const source = object(input, "data must be an object.");
  if (partial && Object.keys(source).length === 0) {
    throw new HttpError(400, "data must contain at least one field.");
  }
  const known = new Set(entity.fields.map((field) => field.name));
  for (const key of Object.keys(source)) {
    if (!known.has(key))
      throw new HttpError(400, `Unknown field: ${entity.name}.${key}.`);
  }
  const output: QueryObject = {};
  for (const field of entity.fields) {
    if (partial && !(field.name in source)) continue;
    const value = validateWriteValue(field, source[field.name], partial);
    if (value !== undefined) output[field.name] = value;
  }
  return output;
}

type PreparedOperation = {
  operation: TransactionOperation;
  id: string;
  targetIds?: string | string[];
  data?: QueryObject;
  relation?: Relation;
};

export function prepareDataTransaction(
  schema: SchemaSpec,
  rawInput: unknown,
  makeId: () => string = id,
): {
  input: ReturnType<typeof dataTransactInputSchema.parse>;
  operations: PreparedOperation[];
  refs: Record<string, string>;
} {
  const input = dataTransactInputSchema.parse(rawInput);
  const refs = new Map<string, { id: string; entity: string }>();
  const createIds = new Map<number, string>();

  input.operations.forEach((operation, index) => {
    if (operation.action !== "create") return;
    requireEntity(schema, operation.entity, `Operation ${index}`);
    const recordId = operation.id ?? makeId();
    createIds.set(index, recordId);
    if (operation.ref) {
      if (refs.has(operation.ref))
        throw new HttpError(
          400,
          `Operation ${index}: duplicate ref ${operation.ref}.`,
        );
      refs.set(operation.ref, { id: recordId, entity: operation.entity });
    }
  });

  const resolveId = (value: string, expectedEntity: string, path: string) => {
    if (value.startsWith("@")) {
      const named = refs.get(value.slice(1));
      if (!named)
        throw new HttpError(400, `${path}: unknown reference ${value}.`);
      if (named.entity !== expectedEntity) {
        throw new HttpError(
          400,
          `${path}: ${value} refers to ${named.entity}, not ${expectedEntity}.`,
        );
      }
      return named.id;
    }
    if (!validUuid(value))
      throw new HttpError(400, `${path} must be a UUID or @ref.`);
    return value;
  };

  const operations = input.operations.map(
    (operation, index): PreparedOperation => {
      try {
        const entity = requireEntity(
          schema,
          operation.entity,
          `Operation ${index}`,
        );
        const recordId =
          operation.action === "create"
            ? (createIds.get(index) as string)
            : resolveId(operation.id, entity.name, `Operation ${index} id`);
        if (operation.action === "create") {
          return {
            operation,
            id: recordId,
            data: validatePayload(entity, operation.data, false),
          };
        }
        if (operation.action === "update" || operation.action === "merge") {
          return {
            operation,
            id: recordId,
            data: validatePayload(entity, operation.data, true),
          };
        }
        if (operation.action === "link" || operation.action === "unlink") {
          const edge = relation(schema, entity.name, operation.label);
          if (!edge)
            throw new HttpError(
              400,
              `Unknown relation: ${entity.name}.${operation.label}.`,
            );
          const values = Array.isArray(operation.targetIds)
            ? operation.targetIds
            : [operation.targetIds];
          if (edge.has === "one" && values.length > 1) {
            throw new HttpError(
              400,
              `${entity.name}.${operation.label} accepts only one target.`,
            );
          }
          const resolved = values.map((value) =>
            resolveId(value, edge.target, `Operation ${index} targetIds`),
          );
          return {
            operation,
            id: recordId,
            relation: edge,
            targetIds: edge.has === "one" ? resolved[0] : resolved,
          };
        }
        return { operation, id: recordId };
      } catch (error) {
        if (
          error instanceof HttpError &&
          !error.message.startsWith(`Operation ${index}`)
        ) {
          throw new HttpError(
            error.status,
            `Operation ${index}: ${error.message}`,
            error.details,
          );
        }
        throw error;
      }
    },
  );

  if (
    !input.dryRun &&
    operations.some(({ operation }) => operation.action === "delete") &&
    !input.confirm
  ) {
    throw new HttpError(
      400,
      "Transactions containing delete require confirm: true.",
    );
  }

  return {
    input,
    operations,
    refs: Object.fromEntries(
      [...refs].map(([name, value]) => [name, value.id]),
    ),
  };
}

export async function transactData(userId: string, rawInput: unknown) {
  const schema = await getLiveSchema(userId);
  return transactDataWithDb(schema, await tenantDb(userId), rawInput);
}

export async function transactDataWithDb(
  schema: SchemaSpec,
  db: Awaited<ReturnType<typeof tenantDb>>,
  rawInput: unknown,
) {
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

  const results = prepared.operations.map(
    ({ operation, id: recordId }, index) => ({
      index,
      action: operation.action,
      entity: operation.entity,
      id: recordId,
    }),
  );
  if (prepared.input.dryRun) {
    return { committed: false, dryRun: true, refs: prepared.refs, results };
  }

  const chunks: TransactionChunk<any, any>[] = prepared.operations.map(
    ({ operation, id: recordId, data: payload, targetIds }) => {
      const target = db.tx[operation.entity][recordId];
      switch (operation.action) {
        case "create":
          return target.create((payload ?? {}) as never);
        case "update":
          return target.update(payload ?? {}, { upsert: false });
        case "merge":
          return target.merge(payload ?? {}, { upsert: false });
        case "delete":
          return target.delete();
        case "link":
          return target.link({ [operation.label]: targetIds });
        case "unlink":
          return target.unlink({ [operation.label]: targetIds });
      }
      throw new Error("Unsupported transaction operation.");
    },
  );
  await db.transact(chunks);
  return { committed: true, refs: prepared.refs, results };
}
