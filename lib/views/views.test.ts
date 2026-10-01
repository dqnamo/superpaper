import { describe, expect, it } from "vitest";
import {
  schemaSpecToSuperlayer,
  superlayerSchemaToSpec,
  viewsOnlySchema,
} from "@/lib/schema/compiler";
import { normalizeSchemaSpec, VIEWS_ENTITY } from "@/lib/schema/spec";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { resolveViewQuery } from "./query-template";
import {
  availableSlug,
  legacyViewQuery,
  parseViewRecord,
  slugify,
  sortViews,
  type ViewSpec,
  ViewValidationError,
  viewCreateSchema,
  viewEntityName,
  viewUpdateSchema,
} from "./spec";

function view(overrides: Partial<ViewSpec> = {}): ViewSpec {
  return {
    id: "view-1",
    name: "Overdue tasks",
    slug: "overdue-tasks",
    query: { tasks: { $: { limit: 50 } } },
    ...overrides,
  };
}

describe("views in the compiled schema", () => {
  it("declares the views entity on every compile so an overwrite push keeps it", () => {
    const compiled = schemaSpecToSuperlayer(STARTER_SCHEMA) as unknown as {
      entities: Record<string, { attrs: Record<string, unknown> }>;
    };
    expect(Object.keys(compiled.entities)).toContain(VIEWS_ENTITY);
    expect(compiled.entities[VIEWS_ENTITY].attrs).toHaveProperty("query");
  });

  it("hides the views entity from the editable schema", () => {
    const roundTripped = superlayerSchemaToSpec(
      schemaSpecToSuperlayer(STARTER_SCHEMA),
    );
    expect(roundTripped.entities.map((entity) => entity.name)).not.toContain(
      VIEWS_ENTITY,
    );
    expect(roundTripped).toEqual(normalizeSchemaSpec(STARTER_SCHEMA));
  });

  it("can push the views entity on its own for a backfill", () => {
    const compiled = viewsOnlySchema() as unknown as {
      entities: Record<
        string,
        { attrs: Record<string, { required: boolean }> }
      >;
    };
    expect(Object.keys(compiled.entities)).toEqual([VIEWS_ENTITY]);
    expect(compiled.entities[VIEWS_ENTITY].attrs.entity.required).toBe(false);
  });
});

describe("view slugs", () => {
  it("derives and de-duplicates slugs", () => {
    expect(slugify("Overdue tasks!")).toBe("overdue-tasks");
    expect(
      availableSlug(
        [
          view({ slug: "overdue-tasks" }),
          view({ id: "view-2", slug: "overdue-tasks-2" }),
        ],
        "Overdue tasks",
      ),
    ).toBe("overdue-tasks-3");
  });

  it("rejects names with nothing to slugify", () => {
    expect(() => slugify("!!!")).toThrow(ViewValidationError);
  });
});

describe("parameterized view queries", () => {
  it("resolves system dates using the supplied timezone", () => {
    const resolved = resolveViewQuery(
      STARTER_SCHEMA,
      {
        tasks: {
          $: {
            where: {
              dueAt: {
                $gte: { $param: "system.today.start" },
                $lt: { $param: "system.today.end" },
              },
            },
          },
        },
      },
      {},
      {
        now: new Date("2026-08-12T12:00:00.000Z"),
        timezone: "Europe/London",
      },
    );

    expect(resolved.entity).toBe("tasks");
    expect(resolved.query).toEqual({
      tasks: {
        $: {
          where: {
            dueAt: {
              $gte: "2026-08-11T23:00:00.000Z",
              $lt: "2026-08-12T23:00:00.000Z",
            },
          },
          limit: 50,
        },
      },
    });
  });

  it("preserves typed input defaults and accepts overrides", () => {
    const resolved = resolveViewQuery(
      STARTER_SCHEMA,
      {
        tasks: {
          $: {
            where: { status: { $param: "input.status" } },
            limit: { $param: "input.limit" },
          },
        },
      },
      { status: "todo", limit: 20 },
      { params: { status: "done" } },
    );
    expect(resolved.query).toEqual({
      tasks: { $: { where: { status: "done" }, limit: 20 } },
    });
  });

  it("rejects missing, unknown, and malformed parameters", () => {
    expect(() =>
      resolveViewQuery(STARTER_SCHEMA, {
        tasks: { $: { where: { status: { $param: "input.status" } } } },
      }),
    ).toThrow(/Missing view parameter/);
    expect(() =>
      resolveViewQuery(
        STARTER_SCHEMA,
        { tasks: {} },
        {},
        { params: { surprise: true } },
      ),
    ).toThrow(/Unknown view parameter/);
    expect(() =>
      resolveViewQuery(STARTER_SCHEMA, {
        tasks: { $: { limit: { $param: 12 } } },
      }),
    ).toThrow(/must only contain/);
  });

  it("requires exactly one known, non-system entity", () => {
    expect(() => viewEntityName(STARTER_SCHEMA, {})).toThrow(/exactly one/);
    expect(() =>
      viewEntityName(STARTER_SCHEMA, { tasks: {}, notes: {} }),
    ).toThrow(/exactly one/);
    expect(() =>
      viewEntityName(STARTER_SCHEMA, { [VIEWS_ENTITY]: {} }),
    ).toThrow(/Unknown entity/);
  });
});

describe("reading stored view rows", () => {
  it("keeps a query row intact", () => {
    const parsed = parseViewRecord({
      id: "abc",
      name: "Open tasks",
      slug: "open-tasks",
      query: { tasks: { $: { where: { status: "todo" } } } },
      parameters: { status: "todo" },
    });
    expect(parsed.query).toEqual({
      tasks: { $: { where: { status: "todo" } } },
    });
    expect(parsed.parameters).toEqual({ status: "todo" });
  });

  it("converts legacy filter-builder rows", () => {
    const stored = {
      entity: "tasks",
      filters: [
        { field: "status", operator: "eq", value: "todo" },
        { field: "dueAt", operator: "lt", value: "2026-08-13" },
      ],
      sort: { field: "dueAt", direction: "asc" },
      limit: 25,
      columns: ["title", "status"],
    };
    expect(legacyViewQuery(stored)).toEqual({
      tasks: {
        $: {
          limit: 25,
          where: {
            and: [{ status: "todo" }, { dueAt: { $lt: "2026-08-13" } }],
          },
          order: { dueAt: "asc" },
          fields: ["id", "title", "status"],
        },
      },
    });
    expect(
      parseViewRecord({ id: "abc", slug: "legacy", ...stored }).query,
    ).toEqual(legacyViewQuery(stored));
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
  it("requires a name and query on create", () => {
    expect(viewCreateSchema.safeParse({ name: "All tasks" }).success).toBe(
      false,
    );
    expect(
      viewCreateSchema.safeParse({
        name: "All tasks",
        query: { tasks: {} },
      }).success,
    ).toBe(true);
  });

  it("rejects a malformed explicit slug", () => {
    expect(
      viewCreateSchema.safeParse({
        name: "A",
        query: { tasks: {} },
        slug: "Not A Slug",
      }).success,
    ).toBe(false);
  });

  it("accepts null on update to clear optional metadata", () => {
    expect(
      viewUpdateSchema.safeParse({ description: null, parameters: null })
        .success,
    ).toBe(true);
  });
});
