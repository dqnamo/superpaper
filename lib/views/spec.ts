import { z } from "zod";
import {
  combineClauses,
  type FilterSpec,
  filterListSchema,
  type SortSpec,
  sortSpecSchema,
} from "@/lib/schema/filters";
import { type SchemaSpec, VIEWS_ENTITY } from "@/lib/schema/spec";

export { VIEWS_ENTITY };

export const VIEW_LIMIT_MAX = 100;

/** Bumped when the `_views` entity shape changes, to trigger a backfill push. */
export const VIEWS_SCHEMA_VERSION = 3;

export type QueryTemplate = Record<string, unknown>;
export type ViewParameters = Record<string, unknown>;

export type ViewSpec = {
  id: string;
  name: string;
  slug: string;
  description?: string;
  query: QueryTemplate;
  parameters?: ViewParameters;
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

const queryTemplateSchema = z.record(z.string(), z.unknown());
const viewParametersSchema = z.record(z.string(), z.unknown());

export const viewCreateSchema = z.object({
  name: z.string().min(1).max(80),
  slug: viewSlugSchema.optional(),
  description: z.string().max(280).optional(),
  query: queryTemplateSchema,
  parameters: viewParametersSchema.optional(),
});

/** Omitted fields are unchanged; `null` clears optional metadata. */
export const viewUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  slug: viewSlugSchema.optional(),
  description: z.string().max(280).nullable().optional(),
  query: queryTemplateSchema.optional(),
  parameters: viewParametersSchema.nullable().optional(),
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

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}

function isoDate(value: unknown): string | undefined {
  if (!value) return;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Convert the legacy filter-builder fields into their equivalent query. */
export function legacyViewQuery(
  stored: Record<string, unknown>,
): QueryTemplate {
  const entity = typeof stored.entity === "string" ? stored.entity : "";
  const parsedFilters = filterListSchema.safeParse(stored.filters ?? []);
  const filters = parsedFilters.success
    ? (parsedFilters.data as FilterSpec[])
    : [];
  const clauses = filters.map((filter) =>
    filter.operator === "eq"
      ? { [filter.field]: filter.value }
      : { [filter.field]: { [`$${filter.operator}`]: filter.value } },
  );
  const parsedSort = sortSpecSchema.safeParse(stored.sort);
  const sort = parsedSort.success ? (parsedSort.data as SortSpec) : undefined;
  const options: Record<string, unknown> = {
    limit:
      typeof stored.limit === "number" && Number.isFinite(stored.limit)
        ? Math.max(1, Math.min(stored.limit, VIEW_LIMIT_MAX))
        : 50,
  };
  const where = combineClauses(clauses);
  if (where) options.where = where;
  const columns = Array.isArray(stored.columns)
    ? stored.columns.filter(
        (column): column is string => typeof column === "string",
      )
    : [];
  if (columns.length > 0) options.fields = ["id", ...new Set(columns)];
  options.order = sort
    ? { [sort.field]: sort.direction }
    : { serverCreatedAt: "desc" };
  return entity ? { [entity]: { $: options } } : {};
}

/**
 * Convert a raw `_views` row into a `ViewSpec`. Legacy rows are converted in
 * memory as a safety net until the schema-version migration backfills them.
 */
export function parseViewRecord(stored: Record<string, unknown>): ViewSpec {
  const query = record(stored.query) ?? legacyViewQuery(stored);
  const parameters = record(stored.parameters);
  return {
    id: String(stored.id),
    name: typeof stored.name === "string" ? stored.name : "Untitled view",
    slug: typeof stored.slug === "string" ? stored.slug : String(stored.id),
    description:
      typeof stored.description === "string" ? stored.description : undefined,
    query,
    parameters,
    createdAt: isoDate(stored.createdAt),
    updatedAt: isoDate(stored.updatedAt),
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

export function viewEntityName(
  schema: SchemaSpec,
  query: QueryTemplate,
): string {
  const names = Object.keys(query);
  if (names.length !== 1) {
    throw new ViewValidationError(
      "A saved view query must contain exactly one top-level entity.",
    );
  }
  const [name] = names;
  if (
    name === VIEWS_ENTITY ||
    !schema.entities.some((item) => item.name === name)
  ) {
    throw new ViewValidationError(`Unknown entity: ${name}`);
  }
  return name;
}
