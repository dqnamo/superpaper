import type { EntitySpec, FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { type QueryObject, type Relation, relation } from "./query";

/**
 * Executes SuperQL against an in-memory copy of one person's records.
 *
 * The same evaluator runs in the browser, over the rows Zero has synced, and
 * on the server, over rows loaded from Postgres, so a saved view returns the
 * same thing in the sidebar and over MCP. Input is assumed to have passed
 * `normalizeDataQuery`; unknown fields simply never match.
 */

export type StoredRecord = {
  id: string;
  entity: string;
  data: Record<string, unknown>;
  createdAt: number;
};

export type StoredLink = {
  link: string;
  sourceId: string;
  targetId: string;
};

export type Dataset = {
  byEntity(entity: string): StoredRecord[];
  byId(id: string): StoredRecord | undefined;
  /** Ids on the other end of `relation` from `recordId`. */
  linked(relation: Relation, recordId: string): string[];
};

export function createDataset(
  records: Iterable<StoredRecord>,
  links: Iterable<StoredLink>,
): Dataset {
  const byEntity = new Map<string, StoredRecord[]>();
  const byId = new Map<string, StoredRecord>();
  for (const record of records) {
    byId.set(record.id, record);
    const list = byEntity.get(record.entity);
    if (list) list.push(record);
    else byEntity.set(record.entity, [record]);
  }
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const link of links) {
    push(forward, `${link.link}\u0000${link.sourceId}`, link.targetId);
    push(reverse, `${link.link}\u0000${link.targetId}`, link.sourceId);
  }
  return {
    byEntity: (entity) => byEntity.get(entity) ?? [],
    byId: (id) => byId.get(id),
    linked: (edge, recordId) =>
      (edge.direction === "forward" ? forward : reverse).get(
        `${edge.link.name}\u0000${recordId}`,
      ) ?? [],
  };
}

type Field = FieldSpec | "id" | "link";

function fieldOf(entity: EntitySpec | undefined, name: string) {
  return entity?.fields.find((field) => field.name === name);
}

function entityOf(schema: SchemaSpec, name: string) {
  return schema.entities.find((entity) => entity.name === name);
}

/** A value reduced to something `===` and `<` can compare. */
function comparable(field: Field, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof field !== "string" && field.type === "date") {
    const time =
      value instanceof Date
        ? value.getTime()
        : typeof value === "number"
          ? value
          : Date.parse(String(value));
    return Number.isNaN(time) ? null : time;
  }
  if (typeof field !== "string" && field.type === "json") {
    return JSON.stringify(value);
  }
  return value;
}

function likePattern(pattern: string, insensitive: boolean): RegExp {
  let source = "";
  for (const character of pattern) {
    if (character === "%") source += "[\\s\\S]*";
    else if (character === "_") source += "[\\s\\S]";
    else source += character.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, insensitive ? "i" : "");
}

/**
 * Every value `path` reaches from `record`. A path crosses zero or more
 * relationships and ends at a field, `id`, or a relationship label (whose
 * values are the linked ids).
 */
function valuesAt(
  schema: SchemaSpec,
  dataset: Dataset,
  record: StoredRecord,
  path: string[],
): { field: Field; values: unknown[] } {
  let current = [record];
  let entityName = record.entity;
  for (const label of path.slice(0, -1)) {
    const edge = relation(schema, entityName, label);
    if (!edge) return { field: "id", values: [] };
    current = current.flatMap((item) =>
      dataset
        .linked(edge, item.id)
        .map((id) => dataset.byId(id))
        .filter((linked): linked is StoredRecord => Boolean(linked)),
    );
    entityName = edge.target;
  }
  const name = path.at(-1) ?? "";
  if (name === "id") {
    return { field: "id", values: current.map((item) => item.id) };
  }
  const field = fieldOf(entityOf(schema, entityName), name);
  if (field) {
    return {
      field,
      values: current.map((item) => comparable(field, item.data[name])),
    };
  }
  const edge = relation(schema, entityName, name);
  if (edge) {
    return {
      field: "link",
      values: current.flatMap((item) => dataset.linked(edge, item.id)),
    };
  }
  return { field: "id", values: [] };
}

function matchesCondition(
  field: Field,
  values: unknown[],
  condition: unknown,
): boolean {
  const present = values.filter((value) => value !== null);
  if (
    condition === null ||
    condition === undefined ||
    typeof condition !== "object" ||
    Array.isArray(condition) ||
    condition instanceof Date
  ) {
    if (condition === null || condition === undefined) {
      return present.length === 0;
    }
    const wanted = comparable(field, condition);
    return present.some((value) => value === wanted);
  }
  return Object.entries(condition as QueryObject).every(
    ([operator, operand]) => {
      switch (operator) {
        case "$isNull":
          return operand ? present.length === 0 : present.length > 0;
        case "$ne":
        case "$not": {
          const wanted = comparable(field, operand);
          return !present.some((value) => value === wanted);
        }
        case "$in": {
          const wanted = new Set(
            (Array.isArray(operand) ? operand : [operand]).map((item) =>
              comparable(field, item),
            ),
          );
          return present.some((value) => wanted.has(value));
        }
        case "$like":
        case "$ilike": {
          const pattern = likePattern(String(operand), operator === "$ilike");
          return present.some(
            (value) => typeof value === "string" && pattern.test(value),
          );
        }
        case "$gt":
        case "$gte":
        case "$lt":
        case "$lte": {
          const bound = comparable(field, operand) as number | string;
          return present.some((value) => {
            if (typeof value !== typeof bound) return false;
            const left = value as number | string;
            if (operator === "$gt") return left > bound;
            if (operator === "$gte") return left >= bound;
            if (operator === "$lt") return left < bound;
            return left <= bound;
          });
        }
        default:
          return false;
      }
    },
  );
}

export function matchesWhere(
  schema: SchemaSpec,
  dataset: Dataset,
  record: StoredRecord,
  where: QueryObject | undefined,
): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "and") {
      return (condition as QueryObject[]).every((clause) =>
        matchesWhere(schema, dataset, record, clause),
      );
    }
    if (key === "or") {
      return (condition as QueryObject[]).some((clause) =>
        matchesWhere(schema, dataset, record, clause),
      );
    }
    const { field, values } = valuesAt(schema, dataset, record, key.split("."));
    return matchesCondition(field, values, condition);
  });
}

function sortRecords(
  schema: SchemaSpec,
  records: StoredRecord[],
  order: QueryObject | undefined,
): StoredRecord[] {
  const [fieldName, direction] = Object.entries(order ?? {})[0] ?? [
    "serverCreatedAt",
    "asc",
  ];
  const sign = direction === "desc" ? -1 : 1;
  const key = (record: StoredRecord): unknown => {
    if (fieldName === "serverCreatedAt") return record.createdAt;
    const field = fieldOf(entityOf(schema, record.entity), fieldName);
    return field ? comparable(field, record.data[fieldName]) : null;
  };
  return records
    .map((record) => ({ record, key: key(record) }))
    .sort((left, right) => {
      // Records without a value go last in either direction.
      if (left.key === null && right.key !== null) return 1;
      if (right.key === null && left.key !== null) return -1;
      if (left.key !== null && right.key !== null && left.key !== right.key) {
        if (typeof left.key === "string" && typeof right.key === "string") {
          return sign * left.key.localeCompare(right.key);
        }
        return sign * ((left.key as number) < (right.key as number) ? -1 : 1);
      }
      if (left.record.createdAt !== right.record.createdAt) {
        return sign * (left.record.createdAt - right.record.createdAt);
      }
      return left.record.id < right.record.id ? -1 : 1;
    })
    .map(({ record }) => record);
}

/** The record as callers see it: id plus fields, with dates as `Date`s. */
export function materialize(
  schema: SchemaSpec,
  record: StoredRecord,
  fields?: unknown,
): Record<string, unknown> {
  const entity = entityOf(schema, record.entity);
  const picked = Array.isArray(fields) ? new Set(fields as string[]) : null;
  const output: Record<string, unknown> = { id: record.id };
  for (const field of entity?.fields ?? []) {
    if (picked && !picked.has(field.name)) continue;
    const value = record.data[field.name];
    if (value === undefined || value === null) continue;
    output[field.name] =
      field.type === "date" ? new Date(value as string | number) : value;
  }
  return output;
}

function evaluateNode(
  schema: SchemaSpec,
  dataset: Dataset,
  records: StoredRecord[],
  node: QueryObject,
): Record<string, unknown>[] {
  const options = (node.$ ?? {}) as QueryObject;
  let selected = records.filter((record) =>
    matchesWhere(schema, dataset, record, options.where as QueryObject),
  );
  selected = sortRecords(schema, selected, options.order as QueryObject);
  if (typeof options.offset === "number" || typeof options.limit === "number") {
    const offset = (options.offset as number | undefined) ?? 0;
    const limit = options.limit as number | undefined;
    selected = selected.slice(
      offset,
      limit === undefined ? undefined : offset + limit,
    );
  }
  return selected.map((record) => {
    const output = materialize(schema, record, options.fields);
    for (const [label, child] of Object.entries(node)) {
      if (label === "$") continue;
      const edge = relation(schema, record.entity, label);
      if (!edge) continue;
      const linked = dataset
        .linked(edge, record.id)
        .map((id) => dataset.byId(id))
        .filter((item): item is StoredRecord => Boolean(item));
      const children = evaluateNode(
        schema,
        dataset,
        linked,
        (child ?? {}) as QueryObject,
      );
      if (edge.has === "one") {
        if (children[0]) output[label] = children[0];
      } else {
        output[label] = children;
      }
    }
    return output;
  });
}

/** Runs a normalized SuperQL query. */
export function evaluateQuery(
  schema: SchemaSpec,
  dataset: Dataset,
  query: QueryObject,
): Record<string, Record<string, unknown>[]> {
  return Object.fromEntries(
    Object.entries(query).map(([entityName, node]) => [
      entityName,
      evaluateNode(
        schema,
        dataset,
        dataset.byEntity(entityName),
        (node ?? {}) as QueryObject,
      ),
    ]),
  );
}

/** Every entity and link a query can touch, so callers load only those. */
export function queryFootprint(
  schema: SchemaSpec,
  query: QueryObject,
): { entities: Set<string>; links: Set<string> } {
  const entities = new Set<string>();
  const links = new Set<string>();
  const visitWhere = (entityName: string, where: unknown) => {
    if (!where || typeof where !== "object") return;
    for (const [key, condition] of Object.entries(where as QueryObject)) {
      if (key === "and" || key === "or") {
        for (const clause of condition as unknown[])
          visitWhere(entityName, clause);
        continue;
      }
      let current = entityName;
      for (const label of key.split(".")) {
        const edge = relation(schema, current, label);
        if (!edge) break;
        links.add(edge.link.name);
        entities.add(edge.target);
        current = edge.target;
      }
    }
  };
  const visit = (entityName: string, node: QueryObject) => {
    entities.add(entityName);
    visitWhere(entityName, (node.$ as QueryObject | undefined)?.where);
    for (const [label, child] of Object.entries(node)) {
      if (label === "$") continue;
      const edge = relation(schema, entityName, label);
      if (!edge) continue;
      links.add(edge.link.name);
      visit(edge.target, (child ?? {}) as QueryObject);
    }
  };
  for (const [entityName, node] of Object.entries(query)) {
    visit(entityName, (node ?? {}) as QueryObject);
  }
  return { entities, links };
}
