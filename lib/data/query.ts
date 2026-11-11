import { z } from "zod";
import { HttpError } from "@/lib/errors";
import type {
  EntitySpec,
  FieldSpec,
  LinkSpec,
  SchemaSpec,
} from "@/lib/schema/spec";
import { findEntity } from "@/lib/schema/spec";

/**
 * Validation for SuperQL, the nested query language Superpaper exposes over
 * MCP, the API and saved views. Runs in the browser and on the server; the
 * evaluator in ./engine.ts executes the normalized result.
 */

const DEFAULT_QUERY_LIMIT = 50;
const MAX_QUERY_LIMIT = 100;
const MAX_QUERY_ENTITIES = 5;
const MAX_QUERY_DEPTH = 3;
const MAX_WHERE_CLAUSES = 50;
const MAX_QUERY_BYTES = 50_000;
export const MAX_RESPONSE_BYTES = 1_000_000;

export type QueryObject = Record<string, unknown>;
export type Relation = {
  link: LinkSpec;
  label: string;
  target: string;
  has: "one" | "many";
  /** "forward" when this entity is the link's forward side (the source). */
  direction: "forward" | "reverse";
};

export function object(value: unknown, message: string): QueryObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, message);
  }
  return value as QueryObject;
}

export function relation(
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
        direction: "forward",
      };
    }
    if (link.reverse.entity === entityName && link.reverse.label === label) {
      return {
        link,
        label,
        target: link.forward.entity,
        has: link.reverse.has,
        direction: "reverse",
      };
    }
  }
}

export function requireEntity(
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

export function validUuid(value: unknown): value is string {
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
        `${operatorPath} is not a supported SuperQL operator.`,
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
