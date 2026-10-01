import { z } from "zod";
import type { EntitySpec } from "./spec";

export const FILTER_OPERATORS = [
  "eq",
  "not",
  "like",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export type FilterSpec = {
  field: string;
  operator: FilterOperator;
  value: unknown;
};

export type SortSpec = { field: string; direction: "asc" | "desc" };

export const filterSpecSchema = z.object({
  field: z.string(),
  operator: z.enum(FILTER_OPERATORS),
  value: z.unknown(),
});

export const filterListSchema = z.array(filterSpecSchema);

export const sortSpecSchema = z.object({
  field: z.string(),
  direction: z.enum(["asc", "desc"]),
});

/** Raised when a filter or sort cannot be satisfied by the live schema. */
export class FilterValidationError extends Error {}

/**
 * Translate validated filters into SuperQL `where` clauses.
 *
 * Superlayer can only apply comparison operators to indexed attributes, so
 * anything beyond an equality check against an unindexed field is rejected
 * here rather than silently returning the wrong rows.
 */
export function filterClauses(
  entity: EntitySpec,
  filters: FilterSpec[],
): Record<string, unknown>[] {
  const fields = new Map(entity.fields.map((field) => [field.name, field]));
  return filters.map((filter) => {
    const field = fields.get(filter.field);
    if (!field) {
      throw new FilterValidationError(
        `Unknown filter field: ${entity.name}.${filter.field}`,
      );
    }
    if (!field.indexed && filter.operator !== "eq") {
      throw new FilterValidationError(
        `${filter.field} must be indexed for this filter.`,
      );
    }
    if (filter.operator === "eq") return { [filter.field]: filter.value };
    return { [filter.field]: { [`$${filter.operator}`]: filter.value } };
  });
}

export function combineClauses(
  clauses: Record<string, unknown>[],
): Record<string, unknown> | undefined {
  if (clauses.length === 0) return;
  return clauses.length === 1 ? clauses[0] : { and: clauses };
}

export function assertSortable(entity: EntitySpec, sort: SortSpec): void {
  const field = entity.fields.find(
    (candidate) => candidate.name === sort.field,
  );
  if (!field) {
    throw new FilterValidationError(
      `Unknown sort field: ${entity.name}.${sort.field}`,
    );
  }
  if (!field.indexed) {
    throw new FilterValidationError("Sorting requires an indexed field.");
  }
}
