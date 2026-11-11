import { describe, expect, it } from "vitest";
import {
  describeChange,
  diffSchemas,
  isDestructive,
  type SchemaChange,
  validateRenames,
} from "./diff";
import type { FieldSpec, LinkSpec, SchemaSpec } from "./spec";
import { STARTER_SCHEMA } from "./starter";

function field(name: string, extra: Partial<FieldSpec> = {}): FieldSpec {
  return {
    name,
    type: "string",
    optional: true,
    indexed: false,
    unique: false,
    ...extra,
  };
}

const link: LinkSpec = {
  name: "taskProject",
  forward: { entity: "tasks", label: "project", has: "one" },
  reverse: { entity: "projects", label: "tasks", has: "many" },
};

const BASE: SchemaSpec = {
  entities: [
    {
      name: "tasks",
      fields: [field("title", { optional: false }), field("notes")],
    },
    { name: "projects", fields: [field("name")] },
  ],
  links: [link],
};

function edit(change: (schema: SchemaSpec) => void): SchemaSpec {
  const next = structuredClone(BASE);
  change(next);
  return next;
}

function tasks(schema: SchemaSpec) {
  return schema.entities[0];
}

describe("diffSchemas", () => {
  it("finds no changes between identical schemas", () => {
    expect(diffSchemas(BASE, structuredClone(BASE))).toEqual([]);
    expect(diffSchemas(STARTER_SCHEMA, STARTER_SCHEMA)).toEqual([]);
  });

  it("ignores key order in links (e.g. after a jsonb round trip)", () => {
    const reordered = edit((schema) => {
      schema.links = [
        {
          reverse: { has: "many", label: "tasks", entity: "projects" },
          forward: { label: "project", has: "one", entity: "tasks" },
          name: "taskProject",
        } as LinkSpec,
      ];
    });
    expect(diffSchemas(reordered, BASE)).toEqual([]);
  });

  it("adds and deletes entities with their fields", () => {
    const next = edit((schema) => {
      schema.entities.splice(1, 1);
      schema.links = [];
      schema.entities.push({ name: "people", fields: [field("email")] });
    });
    const changes = diffSchemas(BASE, next);
    expect(changes).toEqual(
      expect.arrayContaining<SchemaChange>([
        { type: "add-entity", entity: "people" },
        { type: "add-field", entity: "people", field: field("email") },
        { type: "delete-entity", entity: "projects" },
        { type: "delete-link", link },
      ]),
    );
    expect(changes).toHaveLength(4);
  });

  it("adds and deletes fields", () => {
    const next = edit((schema) => {
      tasks(schema).fields = [
        field("title", { optional: false }),
        field("dueAt", { type: "date" }),
      ];
    });
    expect(diffSchemas(BASE, next)).toEqual([
      {
        type: "add-field",
        entity: "tasks",
        field: field("dueAt", { type: "date" }),
      },
      { type: "delete-field", entity: "tasks", field: "notes" },
    ]);
  });

  it("treats a declared rename as a rename, not delete + add", () => {
    const next = edit((schema) => {
      tasks(schema).fields[1] = field("details");
    });
    expect(diffSchemas(BASE, next)).toEqual([
      { type: "add-field", entity: "tasks", field: field("details") },
      { type: "delete-field", entity: "tasks", field: "notes" },
    ]);
    expect(
      diffSchemas(BASE, next, [{ from: "tasks.notes", to: "tasks.details" }]),
    ).toEqual([
      { type: "rename-field", entity: "tasks", from: "notes", to: "details" },
    ]);
  });

  it("reports constraint changes alongside a rename", () => {
    const next = edit((schema) => {
      tasks(schema).fields[1] = field("details", {
        optional: false,
        indexed: true,
        unique: true,
      });
    });
    expect(
      diffSchemas(BASE, next, [{ from: "tasks.notes", to: "tasks.details" }]),
    ).toEqual([
      { type: "rename-field", entity: "tasks", from: "notes", to: "details" },
      { type: "require-field", entity: "tasks", field: "details" },
      { type: "add-unique", entity: "tasks", field: "details" },
      { type: "add-index", entity: "tasks", field: "details" },
    ]);
  });

  it("supports swapping two field names", () => {
    const base = edit((schema) => {
      tasks(schema).fields = [field("a"), field("b", { type: "number" })];
    });
    const next = edit((schema) => {
      tasks(schema).fields = [field("b"), field("a", { type: "number" })];
    });
    expect(
      diffSchemas(base, next, [
        { from: "tasks.a", to: "tasks.b" },
        { from: "tasks.b", to: "tasks.a" },
      ]),
    ).toEqual([
      { type: "rename-field", entity: "tasks", from: "a", to: "b" },
      { type: "rename-field", entity: "tasks", from: "b", to: "a" },
    ]);
  });

  it("reports type, optionality, uniqueness and index changes", () => {
    const loose = edit((schema) => {
      tasks(schema).fields[0] = field("title", {
        type: "json",
        optional: true,
      });
      tasks(schema).fields[1] = field("notes", {
        indexed: true,
        unique: true,
      });
    });
    expect(diffSchemas(BASE, loose)).toEqual([
      {
        type: "change-type",
        entity: "tasks",
        field: "title",
        from: "string",
        to: "json",
      },
      { type: "unrequire-field", entity: "tasks", field: "title" },
      { type: "add-unique", entity: "tasks", field: "notes" },
      { type: "add-index", entity: "tasks", field: "notes" },
    ]);
    expect(diffSchemas(loose, BASE)).toEqual([
      {
        type: "change-type",
        entity: "tasks",
        field: "title",
        from: "json",
        to: "string",
      },
      { type: "require-field", entity: "tasks", field: "title" },
      { type: "remove-unique", entity: "tasks", field: "notes" },
      { type: "remove-index", entity: "tasks", field: "notes" },
    ]);
  });

  it("adds, changes and deletes links", () => {
    const owner: LinkSpec = {
      name: "projectOwner",
      forward: { entity: "projects", label: "owner", has: "one" },
      reverse: { entity: "tasks", label: "ownedProjects", has: "many" },
    };
    const changed: LinkSpec = {
      ...link,
      reverse: { ...link.reverse, has: "one" },
      forward: { ...link.forward, required: true, onDelete: "cascade" },
    };
    expect(
      diffSchemas(
        BASE,
        edit((schema) => {
          schema.links = [changed, owner];
        }),
      ),
    ).toEqual([
      { type: "change-link", from: link, to: changed },
      { type: "add-link", link: owner },
    ]);
  });

  it("rejects invalid renames", () => {
    const next = edit((schema) => {
      tasks(schema).fields[1] = field("details");
    });
    expect(() =>
      diffSchemas(BASE, next, [{ from: "tasks.notes", to: "projects.notes" }]),
    ).toThrow(/within one entity/);
    expect(() =>
      diffSchemas(BASE, next, [{ from: "tasks.missing", to: "tasks.details" }]),
    ).toThrow(/does not exist/);
    expect(() =>
      diffSchemas(BASE, next, [{ from: "tasks.notes", to: "tasks.other" }]),
    ).toThrow(/not in the new schema/);
    expect(() =>
      validateRenames(BASE, BASE, [{ from: "tasks.notes", to: "tasks.title" }]),
    ).toThrow(/still exists/);
  });
});

describe("isDestructive", () => {
  it("flags changes that drop or reinterpret data", () => {
    const destructive: SchemaChange[] = [
      { type: "delete-entity", entity: "tasks" },
      { type: "delete-field", entity: "tasks", field: "notes" },
      { type: "delete-link", link },
      {
        type: "change-type",
        entity: "tasks",
        field: "title",
        from: "string",
        to: "number",
      },
      {
        type: "change-link",
        from: link,
        to: { ...link, reverse: { ...link.reverse, entity: "people" } },
      },
    ];
    const safe: SchemaChange[] = [
      { type: "add-entity", entity: "people" },
      { type: "add-field", entity: "tasks", field: field("x") },
      { type: "rename-field", entity: "tasks", from: "a", to: "b" },
      { type: "require-field", entity: "tasks", field: "title" },
      { type: "add-unique", entity: "tasks", field: "title" },
      { type: "remove-index", entity: "tasks", field: "title" },
      { type: "add-link", link },
      {
        type: "change-link",
        from: link,
        to: { ...link, forward: { ...link.forward, has: "many" } },
      },
    ];
    expect(destructive.filter(isDestructive)).toEqual(destructive);
    expect(safe.filter(isDestructive)).toEqual([]);
  });
});

describe("describeChange", () => {
  it("describes each change for the plan preview", () => {
    expect(
      describeChange({
        type: "add-field",
        entity: "tasks",
        field: field("dueAt", { type: "date" }),
      }),
    ).toBe("Add optional date field tasks.dueAt");
    expect(
      describeChange({
        type: "add-field",
        entity: "tasks",
        field: field("title", { optional: false }),
      }),
    ).toBe("Add required string field tasks.title");
    expect(
      describeChange({
        type: "rename-field",
        entity: "tasks",
        from: "notes",
        to: "details",
      }),
    ).toBe("Rename tasks.notes to tasks.details");
    expect(describeChange({ type: "delete-entity", entity: "tasks" })).toBe(
      "Delete entity tasks and all of its records",
    );
    expect(describeChange({ type: "add-link", link })).toBe(
      "Add relation taskProject: tasks.project (one) ↔ projects.tasks (many)",
    );
  });

  it("has a description for every change type", () => {
    const all = diffSchemas(
      BASE,
      edit((schema) => {
        tasks(schema).fields = [
          field("title", { type: "json", indexed: true, unique: true }),
          field("extra"),
        ];
        schema.entities.splice(1, 1, { name: "people", fields: [] });
        schema.links = [];
      }),
    );
    for (const change of all) {
      expect(describeChange(change)).toMatch(/\S/);
    }
  });
});
