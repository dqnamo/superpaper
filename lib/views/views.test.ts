import { describe, expect, it } from "vitest";
import {
  instantSchemaToSpec,
  schemaSpecToInstant,
  viewsOnlySchema,
} from "@/lib/schema/compiler";
import { normalizeSchemaSpec, VIEWS_ENTITY } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import {
  assertViewMatchesSchema,
  availableSlug,
  parseViewRecord,
  slugify,
  sortViews,
  type ViewSpec,
  ViewValidationError,
  viewCreateSchema,
  viewUpdateSchema,
} from "./spec";

function view(overrides: Partial<ViewSpec> = {}): ViewSpec {
  return {
    id: "view-1",
    name: "Overdue tasks",
    slug: "overdue-tasks",
    entity: "tasks",
    filters: [],
    ...overrides,
  };
}

describe("views in the compiled schema", () => {
  it("declares the views entity on every compile so an overwrite push keeps it", () => {
    const compiled = schemaSpecToInstant(STARTER_SCHEMA) as unknown as {
      entities: Record<string, unknown>;
    };
    expect(Object.keys(compiled.entities)).toContain(VIEWS_ENTITY);
  });

  it("hides the views entity from the editable schema", () => {
    const roundTripped = instantSchemaToSpec(
      schemaSpecToInstant(STARTER_SCHEMA),
    );
    expect(roundTripped.entities.map((entity) => entity.name)).not.toContain(
      VIEWS_ENTITY,
    );
    expect(roundTripped).toEqual(normalizeSchemaSpec(STARTER_SCHEMA));
  });

  it("can push the views entity on its own for a backfill", () => {
    const compiled = viewsOnlySchema() as unknown as {
      entities: Record<string, unknown>;
    };
    expect(Object.keys(compiled.entities)).toEqual([VIEWS_ENTITY]);
  });
});

describe("view slugs", () => {
  it("derives a slug from a name", () => {
    expect(slugify("Overdue tasks!")).toBe("overdue-tasks");
    expect(slugify("  Due   this week  ")).toBe("due-this-week");
  });

  it("rejects names with nothing to slugify", () => {
    expect(() => slugify("!!!")).toThrow(ViewValidationError);
  });

  it("suffixes until the slug is free", () => {
    const existing = [
      view({ slug: "overdue-tasks" }),
      view({ id: "view-2", slug: "overdue-tasks-2" }),
    ];
    expect(availableSlug(existing, "Overdue tasks")).toBe("overdue-tasks-3");
  });
});

describe("validating a view against the live schema", () => {
  it("accepts a view that matches", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, {
        entity: "tasks",
        filters: [{ field: "status", operator: "eq", value: "todo" }],
        sort: { field: "dueAt", direction: "asc" },
        columns: ["title", "status"],
      }),
    ).not.toThrow();
  });

  it("rejects an unknown entity", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, { entity: "missing" }),
    ).toThrow(ViewValidationError);
  });

  it("rejects the reserved views entity as a target", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, { entity: VIEWS_ENTITY }),
    ).toThrow(ViewValidationError);
  });

  it("rejects an unknown filter field", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, {
        entity: "tasks",
        filters: [{ field: "nope", operator: "eq", value: 1 }],
      }),
    ).toThrow(/Unknown filter field/);
  });

  it("rejects comparisons against unindexed fields", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, {
        entity: "tasks",
        // `title` exists but is not indexed, so only `eq` is available.
        filters: [{ field: "title", operator: "like", value: "%a%" }],
      }),
    ).toThrow(/must be indexed/);
  });

  it("rejects sorting by an unindexed field", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, {
        entity: "tasks",
        sort: { field: "title", direction: "asc" },
      }),
    ).toThrow(/indexed/);
  });

  it("rejects unknown columns", () => {
    expect(() =>
      assertViewMatchesSchema(STARTER_SCHEMA, {
        entity: "tasks",
        columns: ["title", "nope"],
      }),
    ).toThrow(/Unknown column/);
  });
});

describe("reading stored view rows", () => {
  it("keeps a well-formed row intact", () => {
    const parsed = parseViewRecord({
      id: "abc",
      name: "Overdue tasks",
      slug: "overdue-tasks",
      entity: "tasks",
      filters: [{ field: "status", operator: "eq", value: "todo" }],
      sort: { field: "dueAt", direction: "desc" },
      limit: 25,
      columns: ["title"],
    });
    expect(parsed.filters).toHaveLength(1);
    expect(parsed.sort).toEqual({ field: "dueAt", direction: "desc" });
    expect(parsed.limit).toBe(25);
    expect(parsed.columns).toEqual(["title"]);
  });

  it("survives rows written with junk in the JSON columns", () => {
    const parsed = parseViewRecord({
      id: "abc",
      slug: "broken",
      entity: "tasks",
      filters: "not-an-array",
      sort: { field: 12 },
      limit: "many",
      columns: {},
    });
    expect(parsed.filters).toEqual([]);
    expect(parsed.sort).toBeUndefined();
    expect(parsed.limit).toBeUndefined();
    expect(parsed.columns).toBeUndefined();
    expect(parsed.name).toBe("Untitled view");
  });

  it("clamps an oversized stored limit", () => {
    expect(parseViewRecord({ id: "a", limit: 5000 }).limit).toBe(100);
  });

  it("sorts views by name", () => {
    const sorted = sortViews([
      view({ id: "b", name: "Zebra" }),
      view({ id: "a", name: "Apple" }),
    ]);
    expect(sorted.map((item) => item.name)).toEqual(["Apple", "Zebra"]);
  });
});

describe("view input schemas", () => {
  it("requires a name and an entity on create", () => {
    expect(viewCreateSchema.safeParse({ entity: "tasks" }).success).toBe(false);
    expect(
      viewCreateSchema.safeParse({ name: "All tasks", entity: "tasks" })
        .success,
    ).toBe(true);
  });

  it("rejects an oversized page size", () => {
    expect(
      viewCreateSchema.safeParse({ name: "A", entity: "tasks", limit: 5000 })
        .success,
    ).toBe(false);
  });

  it("rejects a malformed explicit slug", () => {
    expect(
      viewCreateSchema.safeParse({
        name: "A",
        entity: "tasks",
        slug: "Not A Slug",
      }).success,
    ).toBe(false);
  });

  it("accepts null on update to clear an optional field", () => {
    const parsed = viewUpdateSchema.safeParse({ sort: null, limit: null });
    expect(parsed.success).toBe(true);
  });
});
