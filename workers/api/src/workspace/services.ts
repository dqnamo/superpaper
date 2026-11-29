import {
  createDataset,
  evaluateQuery,
  queryFootprint,
} from "@/lib/data/engine";
import { newId } from "@/lib/data/ids";
import {
  MAX_RESPONSE_BYTES,
  normalizeDataQuery,
  type QueryObject,
  relation,
  requireEntity,
} from "@/lib/data/query";
import type { TransactionOperation } from "@/lib/data/spec";
import { validatePayload } from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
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
import type { ViewRow } from "@/lib/sync/protocol";
import { resolveViewQuery } from "@/lib/views/query-template";
import {
  parseViewRecord,
  slugify,
  sortViews,
  type ViewSpec,
  ViewValidationError,
  viewCreateSchema,
  viewUpdateSchema,
} from "@/lib/views/spec";
import { loadLinks, loadRecords, putView, readView, readViews } from "./store";

/**
 * The record, view and query services from lib/server, over one workspace's
 * SQLite. Reads run directly; writes return operations or rows for
 * Workspace to apply inside a versioned transaction.
 */

/** Caller mistakes (bad filters, bad views) become 400s. */
function asBadRequest<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (
      error instanceof FilterValidationError ||
      error instanceof ViewValidationError
    ) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }
}

function badRequest(error: unknown, fallback: string): never {
  if (error instanceof HttpError) throw error;
  throw new HttpError(400, error instanceof Error ? error.message : fallback);
}

/** Loads the rows a query can reach and runs it with the shared evaluator. */
export function runQuery(
  sql: SqlStorage,
  schema: SchemaSpec,
  query: QueryObject,
) {
  const { entities, links } = queryFootprint(schema, query);
  return evaluateQuery(
    schema,
    createDataset(loadRecords(sql, entities), loadLinks(sql, links)),
    query,
  );
}

function checkSize(data: unknown, message: string) {
  if (JSON.stringify(data).length > MAX_RESPONSE_BYTES) {
    throw new HttpError(413, message);
  }
}

export function queryData(sql: SqlStorage, schema: SchemaSpec, input: unknown) {
  let query: QueryObject;
  try {
    query = normalizeDataQuery(schema, input);
  } catch (error) {
    badRequest(error, "Invalid query.");
  }
  const data = runQuery(sql, schema, query);
  checkSize(
    data,
    "Query result is too large. Use fields, filters, or a smaller limit.",
  );
  return { data };
}

// ---------------------------------------------------------------------------
// REST records (/api/entities, /api/links)
// ---------------------------------------------------------------------------

export type ListRecordsOptions = {
  limit?: number;
  offset?: number;
  sort?: SortSpec;
  filters?: unknown;
};

function filterWhere(entity: EntitySpec, input: unknown) {
  const parsed = filterListSchema.safeParse(input ?? []);
  if (!parsed.success) throw new HttpError(400, "Invalid filters.");
  const filters = parsed.data as FilterSpec[];
  if (!filters.length) return;
  return asBadRequest(() => combineClauses(filterClauses(entity, filters)));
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

function entityOf(schema: SchemaSpec, name: string) {
  try {
    return requireEntity(schema, name);
  } catch (error) {
    badRequest(error, `Unknown entity: ${name}`);
  }
}

export function listRecords(
  sql: SqlStorage,
  schema: SchemaSpec,
  entityName: string,
  options: ListRecordsOptions = {},
) {
  const entity = entityOf(schema, entityName);
  const limit = Math.max(1, Math.min(Number(options.limit) || 50, 100));
  const offset = Math.max(0, Number(options.offset) || 0);
  const queryOptions: QueryObject = { limit, offset };
  const where = filterWhere(entity, options.filters);
  if (where) queryOptions.where = where;
  if (options.sort) {
    const sort = options.sort;
    asBadRequest(() => assertSortable(entity, sort));
    queryOptions.order = { [sort.field]: sort.direction };
  } else {
    queryOptions.order = { serverCreatedAt: "desc" };
  }
  const result = runQuery(sql, schema, {
    [entityName]: { $: queryOptions, ...relationQueries(schema, entityName) },
  });
  return { records: result[entityName] ?? [], limit, offset };
}

/** The operation behind each REST write. */
export const restOperations = {
  create(schema: SchemaSpec, entityName: string, data: unknown) {
    const entity = entityOf(schema, entityName);
    const id = newId();
    const operation: TransactionOperation = {
      action: "create",
      entity: entityName,
      id,
      data: validatePayload(entity, data, false),
    };
    return { id, operation };
  },
  update(schema: SchemaSpec, entityName: string, id: string, data: unknown) {
    const entity = entityOf(schema, entityName);
    const operation: TransactionOperation = {
      action: "update",
      entity: entityName,
      id,
      data: validatePayload(entity, data, true),
    };
    return { id, operation };
  },
  delete(_schema: SchemaSpec, entityName: string, id: string) {
    const operation: TransactionOperation = {
      action: "delete",
      entity: entityName,
      id,
    };
    return { id, operation };
  },
  link(
    schema: SchemaSpec,
    entityName: string,
    id: string,
    label: string,
    targetIds: string | string[],
    unlink: boolean,
  ) {
    if (!relation(schema, entityName, label))
      throw new HttpError(400, `Unknown relation: ${entityName}.${label}`);
    const operation: TransactionOperation = {
      action: unlink ? "unlink" : "link",
      entity: entityName,
      id,
      label,
      targetIds,
    };
    return { id, operation };
  },
};

// ---------------------------------------------------------------------------
// Saved views (MCP views_* tools)
// ---------------------------------------------------------------------------

const MAX_VIEWS = 500;

function toSpec(row: ViewRow): ViewSpec {
  return parseViewRecord(row as unknown as Record<string, unknown>);
}

export function listViews(sql: SqlStorage): ViewSpec[] {
  return sortViews(readViews(sql).slice(0, MAX_VIEWS).map(toSpec));
}

export function getView(sql: SqlStorage, slug: string): ViewSpec {
  const row = readView(sql, "slug", slug);
  if (!row) throw new HttpError(404, `Unknown view: ${slug}`);
  return toSpec(row);
}

function parseInput<T>(schema: { parse(input: unknown): T }, input: unknown) {
  try {
    return schema.parse(input);
  } catch (error) {
    badRequest(error, "Invalid view.");
  }
}

function assertSlugAvailable(sql: SqlStorage, slug: string) {
  if (readView(sql, "slug", slug)) {
    throw new HttpError(409, `A view named "${slug}" already exists.`);
  }
}

function checkViewQuery(
  schema: SchemaSpec,
  query: Record<string, unknown>,
  parameters: Record<string, unknown> | undefined,
) {
  asBadRequest(() => {
    const resolved = resolveViewQuery(schema, query, parameters);
    try {
      normalizeDataQuery(schema, resolved.query);
    } catch (error) {
      badRequest(error, "Invalid view query.");
    }
  });
}

/** Call inside a write. */
export function createView(
  sql: SqlStorage,
  schema: SchemaSpec,
  input: unknown,
  now = Date.now(),
): ViewSpec {
  const parsed = parseInput(viewCreateSchema, input);
  checkViewQuery(schema, parsed.query, parsed.parameters);
  let slug: string;
  if (parsed.slug) {
    slug = parsed.slug;
    assertSlugAvailable(sql, slug);
  } else {
    const base = asBadRequest(() => slugify(parsed.name));
    const taken = new Set(readViews(sql).map((view) => view.slug));
    slug = base;
    for (let suffix = 2; taken.has(slug); suffix += 1) {
      slug = `${base}-${suffix}`;
    }
  }
  putView(sql, {
    id: crypto.randomUUID(),
    slug,
    name: parsed.name,
    description: parsed.description ?? null,
    query: parsed.query,
    parameters: parsed.parameters ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return getView(sql, slug);
}

/** Call inside a write. */
export function updateView(
  sql: SqlStorage,
  schema: SchemaSpec,
  slug: string,
  input: unknown,
  now = Date.now(),
): ViewSpec {
  const parsed = parseInput(viewUpdateSchema, input);
  const current = readView(sql, "slug", slug);
  if (!current) throw new HttpError(404, `Unknown view: ${slug}`);
  const nextQuery = parsed.query ?? current.query;
  const nextParameters =
    parsed.parameters === null
      ? undefined
      : (parsed.parameters ?? current.parameters ?? undefined);
  checkViewQuery(schema, nextQuery, nextParameters);
  let nextSlug = current.slug;
  if (parsed.slug && parsed.slug !== current.slug) {
    assertSlugAvailable(sql, parsed.slug);
    nextSlug = parsed.slug;
  }
  putView(sql, {
    ...current,
    name: parsed.name ?? current.name,
    slug: nextSlug,
    description:
      parsed.description === undefined
        ? current.description
        : parsed.description,
    query: nextQuery,
    parameters: nextParameters ?? null,
    updatedAt: now,
  });
  return getView(sql, nextSlug);
}

/** Call inside a write. */
export function deleteView(sql: SqlStorage, slug: string) {
  const view = getView(sql, slug);
  sql.exec("delete from views where id = ?", view.id);
  return { slug, deleted: true as const };
}

export function runView(
  sql: SqlStorage,
  schema: SchemaSpec,
  slug: string,
  options: { params?: Record<string, unknown>; timezone?: string } = {},
) {
  const view = getView(sql, slug);
  const resolved = asBadRequest(() =>
    resolveViewQuery(schema, view.query, view.parameters, {
      params: options.params,
      timezone: options.timezone,
    }),
  );
  let query: QueryObject;
  try {
    query = normalizeDataQuery(schema, resolved.query);
  } catch (error) {
    badRequest(error, "Invalid view query.");
  }
  const data = runQuery(sql, schema, query);
  checkSize(data, "View result is too large. Lower its limit or add filters.");
  return { view, query, data };
}
