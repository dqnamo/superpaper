import { z } from "zod";
import {
  assertSortable,
  type FilterSpec,
  FilterValidationError,
  filterClauses,
  filterListSchema,
  type SortSpec,
  sortSpecSchema,
} from "@/lib/schema/filters";
import { findEntity, type SchemaSpec, VIEWS_ENTITY } from "@/lib/schema/spec";

export { VIEWS_ENTITY };

export const VIEW_LIMIT_MAX = 100;
export const VIEW_LIMIT_DEFAULT = 50;

/** Bumped when the `_views` entity shape changes, to trigger a backfill push. */
export const VIEWS_SCHEMA_VERSION = 1;

export type ViewSpec = {
  id: string;
  name: string;
  slug: string;
  entity: string;
  description?: string;
  filters: FilterSpec[];
  sort?: SortSpec;
  limit?: number;
  columns?: string[];
  createdAt?: string;
  updatedAt?: string;
};

/** Raised when a view cannot be satisfied by the live schema. */
export class ViewValidationError extends Error {}

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const viewSlugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(slugPattern, "Use lowercase letters, numbers, and hyphens.");

export const viewCreateSchema = z.object({
  name: z.string().min(1).max(80),
  slug: viewSlugSchema.optional(),
  entity: z.string().min(1),
  description: z.string().max(280).optional(),
  filters: filterListSchema.optional(),
  sort: sortSpecSchema.optional(),
  limit: z.number().int().min(1).max(VIEW_LIMIT_MAX).optional(),
  columns: z.array(z.string()).max(50).optional(),
});

/**
 * Update accepts `null` on optional fields to clear them; omitting a field
 * leaves it untouched.
 */
export const viewUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  slug: viewSlugSchema.optional(),
  entity: z.string().min(1).optional(),
  description: z.string().max(280).nullable().optional(),
  filters: filterListSchema.optional(),
  sort: sortSpecSchema.nullable().optional(),
  limit: z.number().int().min(1).max(VIEW_LIMIT_MAX).nullable().optional(),
  columns: z.array(z.string()).max(50).nullable().optional(),
});

export type ViewCreateInput = z.infer<typeof viewCreateSchema>;
export type ViewUpdateInput = z.infer<typeof viewUpdateSchema>;

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (!slug) {
    throw new ViewValidationError(
      "Give the view a name containing letters or numbers.",
    );
  }
  return slug;
}

/**
 * Confirm every entity, field, filter, sort, and column in a view still
 * resolves against the live schema. Views outlive the schema they were built
 * against, so this runs on write *and* on read.
 */
export function assertViewMatchesSchema(
  schema: SchemaSpec,
  view: Pick<ViewSpec, "entity"> &
    Partial<Pick<ViewSpec, "filters" | "sort" | "columns">>,
): void {
  if (view.entity === VIEWS_ENTITY) {
    throw new ViewValidationError("Views cannot target the views entity.");
  }
  let entity: ReturnType<typeof findEntity>;
  try {
    entity = findEntity(schema, view.entity);
  } catch {
    throw new ViewValidationError(`Unknown entity: ${view.entity}`);
  }
  try {
    filterClauses(entity, view.filters ?? []);
    if (view.sort) assertSortable(entity, view.sort);
  } catch (error) {
    if (error instanceof FilterValidationError) {
      throw new ViewValidationError(error.message);
    }
    throw error;
  }
  const fields = new Set(entity.fields.map((field) => field.name));
  for (const column of view.columns ?? []) {
    if (!fields.has(column)) {
      throw new ViewValidationError(`Unknown column: ${view.entity}.${column}`);
    }
  }
}

function optionalStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const columns = value.filter(
    (item): item is string => typeof item === "string",
  );
  return columns.length ? columns : undefined;
}

function isoDate(value: unknown): string | undefined {
  if (!value) return;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * Convert a raw `_views` row into a `ViewSpec`. Rows are written by both the
 * browser and MCP, so nothing here trusts the stored shape.
 */
export function parseViewRecord(record: Record<string, unknown>): ViewSpec {
  const filters = filterListSchema.safeParse(record.filters ?? []);
  const sort = sortSpecSchema.safeParse(record.sort);
  return {
    id: String(record.id),
    name: typeof record.name === "string" ? record.name : "Untitled view",
    slug: typeof record.slug === "string" ? record.slug : String(record.id),
    entity: typeof record.entity === "string" ? record.entity : "",
    description:
      typeof record.description === "string" ? record.description : undefined,
    filters: filters.success ? (filters.data as FilterSpec[]) : [],
    sort: sort.success ? sort.data : undefined,
    limit:
      typeof record.limit === "number" && Number.isFinite(record.limit)
        ? Math.max(1, Math.min(record.limit, VIEW_LIMIT_MAX))
        : undefined,
    columns: optionalStringArray(record.columns),
    createdAt: isoDate(record.createdAt),
    updatedAt: isoDate(record.updatedAt),
  };
}

export function sortViews(views: ViewSpec[]): ViewSpec[] {
  return [...views].sort((a, b) => a.name.localeCompare(b.name));
}

/** Derive a slug from a name, suffixing until it no longer collides. */
export function availableSlug(existing: ViewSpec[], name: string): string {
  const base = slugify(name);
  const taken = new Set(existing.map((view) => view.slug));
  let slug = base;
  for (let suffix = 2; taken.has(slug); suffix += 1) {
    slug = `${base}-${suffix}`;
  }
  return slug;
}
