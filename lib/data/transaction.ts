import { HttpError } from "@/lib/errors";
import type { EntitySpec, FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { linkRowId, newId } from "./ids";
import {
  object,
  type QueryObject,
  type Relation,
  relation,
  requireEntity,
  validUuid,
} from "./query";
import { dataTransactInputSchema, type TransactionOperation } from "./spec";

/**
 * Validation and execution of record writes. Shared by the browser (inside
 * Zero's optimistic mutator, over locally synced rows) and the server (the
 * same mutator against Postgres, and MCP/API writes), so both enforce the
 * same rules. The server run is authoritative.
 */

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
    if (field.optional) return partial ? null : undefined;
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
        value instanceof Date
          ? value
          : typeof value === "number"
            ? new Date(value)
            : new Date(String(value));
      if (Number.isNaN(parsed.getTime()))
        throw new HttpError(400, `${field.name} must be a date.`);
      return parsed.toISOString();
    }
    case "json":
      return value;
  }
}

/**
 * Checks a write payload against the entity. A partial payload may omit
 * fields; `null` in a partial payload clears an optional field.
 */
export function validatePayload(
  entity: EntitySpec,
  input: unknown,
  partial: boolean,
): QueryObject {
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

export type PreparedOperation = {
  operation: TransactionOperation;
  id: string;
  targetIds?: string[];
  data?: QueryObject;
  relation?: Relation;
};

export type PreparedTransaction = {
  operations: PreparedOperation[];
  refs: Record<string, string>;
  dryRun: boolean;
};

/**
 * Validates a public (MCP/API) transaction and resolves `@ref` ids.
 * Deletes need `confirm: true` unless it is a dry run.
 */
export function prepareDataTransaction(
  schema: SchemaSpec,
  rawInput: unknown,
  makeId: () => string = newId,
): PreparedTransaction {
  const input = dataTransactInputSchema.parse(rawInput);
  const prepared = prepareOperations(schema, input.operations, makeId);
  if (
    !input.dryRun &&
    input.operations.some((operation) => operation.action === "delete") &&
    !input.confirm
  ) {
    throw new HttpError(
      400,
      "Transactions containing delete require confirm: true.",
    );
  }
  return { ...prepared, dryRun: Boolean(input.dryRun) };
}

export function prepareOperations(
  schema: SchemaSpec,
  operationsInput: TransactionOperation[],
  makeId: () => string = newId,
): Omit<PreparedTransaction, "dryRun"> {
  const refs = new Map<string, { id: string; entity: string }>();
  const createIds = new Map<number, string>();

  operationsInput.forEach((operation, index) => {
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

  const operations = operationsInput.map(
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
        switch (operation.action) {
          case "create":
            return {
              operation,
              id: recordId,
              data: validatePayload(entity, operation.data, false),
            };
          case "update":
          case "merge":
          case "upsert":
            return {
              operation,
              id: recordId,
              data: validatePayload(entity, operation.data, true),
            };
          case "link":
          case "unlink": {
            const edge = relation(schema, entity.name, operation.label);
            if (!edge)
              throw new HttpError(
                400,
                `Unknown relation: ${entity.name}.${operation.label}.`,
              );
            const values = Array.isArray(operation.targetIds)
              ? operation.targetIds
              : [operation.targetIds];
            if (
              operation.action === "link" &&
              edge.has === "one" &&
              values.length > 1
            ) {
              throw new HttpError(
                400,
                `${entity.name}.${operation.label} accepts only one target.`,
              );
            }
            return {
              operation,
              id: recordId,
              relation: edge,
              targetIds: values.map((value) =>
                resolveId(value, edge.target, `Operation ${index} targetIds`),
              ),
            };
          }
          case "delete":
            return { operation, id: recordId };
        }
        throw new HttpError(400, `Operation ${index}: unsupported action.`);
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

  return {
    operations,
    refs: Object.fromEntries(
      [...refs].map(([name, value]) => [name, value.id]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export type StoreRecord = {
  id: string;
  entity: string;
  data: Record<string, unknown>;
};

export type StoreLink = {
  id: string;
  link: string;
  sourceId: string;
  targetId: string;
};

/** The reads and writes a transaction needs, scoped to one person. */
export interface RecordStore {
  getRecord(id: string): Promise<StoreRecord | undefined>;
  recordsOf(entity: string): Promise<StoreRecord[]>;
  insertRecord(record: StoreRecord): Promise<void>;
  updateRecord(id: string, data: Record<string, unknown>): Promise<void>;
  deleteRecord(id: string): Promise<void>;
  linksFrom(link: string, sourceId: string): Promise<StoreLink[]>;
  linksTo(link: string, targetId: string): Promise<StoreLink[]>;
  insertLink(link: StoreLink): Promise<void>;
  deleteLink(id: string): Promise<void>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch;
  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete output[key];
    else output[key] = deepMerge(base[key], value);
  }
  return output;
}

function applyPatch(
  current: Record<string, unknown>,
  patch: QueryObject,
  deep: boolean,
): Record<string, unknown> {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = deep ? deepMerge(current[key], value) : value;
  }
  return next;
}

/** Links of `relation` attached to `recordId`, seen from that record. */
function linksOn(store: RecordStore, edge: Relation, recordId: string) {
  return edge.direction === "forward"
    ? store.linksFrom(edge.link.name, recordId)
    : store.linksTo(edge.link.name, recordId);
}

function otherEnd(edge: Relation, row: StoreLink) {
  return edge.direction === "forward" ? row.targetId : row.sourceId;
}

function entityLinks(schema: SchemaSpec, entityName: string): Relation[] {
  return schema.links.flatMap((link) => {
    const edges: Relation[] = [];
    if (link.forward.entity === entityName) {
      const edge = relation(schema, entityName, link.forward.label);
      if (edge?.link === link) edges.push(edge);
    }
    if (link.reverse.entity === entityName) {
      const edge = relation(schema, entityName, link.reverse.label);
      if (edge?.link === link) edges.push(edge);
    }
    return edges;
  });
}

export type TransactionResult = {
  index: number;
  action: TransactionOperation["action"];
  entity: string;
  id: string;
};

/**
 * Applies prepared operations in order, then checks unique fields and
 * required links across everything the transaction touched. Throws an
 * HttpError (and the caller's transaction rolls back) on any violation.
 */
export async function applyOperations(
  schema: SchemaSpec,
  store: RecordStore,
  operations: PreparedOperation[],
): Promise<TransactionResult[]> {
  const touched = new Set<string>();
  const deleted = new Set<string>();

  const requireRecord = async (id: string, entity: string, index: number) => {
    const record = await store.getRecord(id);
    if (!record || record.entity !== entity) {
      throw new HttpError(
        404,
        `Operation ${index}: ${entity} record ${id} does not exist.`,
      );
    }
    return record;
  };

  const removeRecord = async (record: StoreRecord) => {
    if (deleted.has(record.id)) return;
    deleted.add(record.id);
    const cascade: string[] = [];
    for (const edge of entityLinks(schema, record.entity)) {
      // A side marked onDelete: cascade is deleted with the record it links to.
      const otherSide =
        edge.direction === "forward" ? edge.link.reverse : edge.link.forward;
      for (const row of await linksOn(store, edge, record.id)) {
        await store.deleteLink(row.id);
        const other = otherEnd(edge, row);
        if (otherSide.onDelete === "cascade") cascade.push(other);
        else touched.add(other);
      }
    }
    await store.deleteRecord(record.id);
    for (const id of cascade) {
      const linked = await store.getRecord(id);
      if (linked) await removeRecord(linked);
    }
  };

  const results: TransactionResult[] = [];
  for (const [index, prepared] of operations.entries()) {
    const { operation, id } = prepared;
    const entity = requireEntity(schema, operation.entity);
    switch (operation.action) {
      case "create": {
        if (await store.getRecord(id)) {
          throw new HttpError(409, `Operation ${index}: ${id} already exists.`);
        }
        await store.insertRecord({
          id,
          entity: entity.name,
          data: prepared.data ?? {},
        });
        touched.add(id);
        break;
      }
      case "upsert": {
        const existing = await store.getRecord(id);
        if (existing && existing.entity !== entity.name) {
          throw new HttpError(
            409,
            `Operation ${index}: ${id} is a ${existing.entity} record.`,
          );
        }
        if (existing) {
          await store.updateRecord(
            id,
            applyPatch(existing.data, prepared.data ?? {}, false),
          );
        } else {
          const data = applyPatch({}, prepared.data ?? {}, false);
          for (const field of entity.fields) {
            if (!field.optional && data[field.name] === undefined) {
              throw new HttpError(
                400,
                `Operation ${index}: ${field.name} is required.`,
              );
            }
          }
          await store.insertRecord({ id, entity: entity.name, data });
        }
        touched.add(id);
        break;
      }
      case "update":
      case "merge": {
        const existing = await requireRecord(id, entity.name, index);
        await store.updateRecord(
          id,
          applyPatch(
            existing.data,
            prepared.data ?? {},
            operation.action === "merge",
          ),
        );
        touched.add(id);
        break;
      }
      case "delete": {
        const existing = await store.getRecord(id);
        if (existing && existing.entity === entity.name) {
          await removeRecord(existing);
        }
        break;
      }
      case "link":
      case "unlink": {
        const edge = prepared.relation as Relation;
        await requireRecord(id, entity.name, index);
        const targets = prepared.targetIds ?? [];
        const rowFor = (targetId: string) => {
          const sourceId = edge.direction === "forward" ? id : targetId;
          const target = edge.direction === "forward" ? targetId : id;
          return {
            id: linkRowId(edge.link.name, sourceId, target),
            link: edge.link.name,
            sourceId,
            targetId: target,
          };
        };
        if (operation.action === "unlink") {
          for (const targetId of targets) {
            await store.deleteLink(rowFor(targetId).id);
            touched.add(targetId);
          }
          touched.add(id);
          break;
        }
        const reverseEdge = relation(
          schema,
          edge.target,
          edge.direction === "forward"
            ? edge.link.reverse.label
            : edge.link.forward.label,
        ) as Relation;
        for (const targetId of targets) {
          await requireRecord(targetId, edge.target, index);
          const row = rowFor(targetId);
          // A has-one side keeps only its newest link.
          if (edge.has === "one") {
            for (const existing of await linksOn(store, edge, id)) {
              if (existing.id === row.id) continue;
              await store.deleteLink(existing.id);
              touched.add(otherEnd(edge, existing));
            }
          }
          if (reverseEdge.has === "one") {
            for (const existing of await linksOn(
              store,
              reverseEdge,
              targetId,
            )) {
              if (existing.id === row.id) continue;
              await store.deleteLink(existing.id);
              touched.add(otherEnd(reverseEdge, existing));
            }
          }
          const already = (await linksOn(store, edge, id)).some(
            (existing) => existing.id === row.id,
          );
          if (!already) await store.insertLink(row);
          touched.add(targetId);
        }
        touched.add(id);
        break;
      }
    }
    results.push({ index, action: operation.action, entity: entity.name, id });
  }

  await checkConstraints(schema, store, touched, deleted);
  return results;
}

/** Unique fields and required links of `touched` records, minus `deleted`. */
export async function checkConstraints(
  schema: SchemaSpec,
  store: RecordStore,
  touched: Set<string>,
  deleted: Set<string>,
) {
  const records: StoreRecord[] = [];
  for (const id of touched) {
    if (deleted.has(id)) continue;
    const record = await store.getRecord(id);
    if (record) records.push(record);
  }
  const byEntity = new Map<string, StoreRecord[]>();
  for (const record of records) {
    byEntity.set(record.entity, [
      ...(byEntity.get(record.entity) ?? []),
      record,
    ]);
  }
  for (const [entityName, changed] of byEntity) {
    const entity = schema.entities.find(
      (candidate) => candidate.name === entityName,
    );
    if (!entity) continue;
    const uniqueFields = entity.fields.filter((field) => field.unique);
    if (uniqueFields.length > 0) {
      const all = await store.recordsOf(entityName);
      for (const field of uniqueFields) {
        for (const record of changed) {
          const value = record.data[field.name];
          if (value === undefined || value === null) continue;
          const clash = all.find(
            (other) =>
              other.id !== record.id &&
              JSON.stringify(other.data[field.name]) === JSON.stringify(value),
          );
          if (clash) {
            throw new HttpError(
              409,
              `Another ${entityName} record already has ${field.name} = ${JSON.stringify(value)}.`,
            );
          }
        }
      }
    }
    for (const edge of entityLinks(schema, entityName)) {
      const side =
        edge.direction === "forward" ? edge.link.forward : edge.link.reverse;
      if (!side.required) continue;
      for (const record of changed) {
        if ((await linksOn(store, edge, record.id)).length === 0) {
          throw new HttpError(
            400,
            `${entityName} ${record.id} must be linked through ${edge.label}.`,
          );
        }
      }
    }
  }
}
