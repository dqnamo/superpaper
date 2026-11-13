import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/errors";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { normalizeDataQuery, relation } from "./query";

describe("SuperQL validation", () => {
  it("adds a safe top-level limit and preserves nested relationship queries", () => {
    expect(
      normalizeDataQuery(STARTER_SCHEMA, {
        notes: {
          $: {
            where: { "tags.name": { $ilike: "%work%" } },
            fields: ["id", "title"],
          },
          tags: { $: { fields: ["name"] } },
        },
      }),
    ).toEqual({
      notes: {
        $: {
          where: { "tags.name": { $ilike: "%work%" } },
          fields: ["id", "title"],
          limit: 50,
        },
        tags: { $: { fields: ["name"] } },
      },
    });
  });

  it("defaults a bare entity query to 50 records", () => {
    expect(normalizeDataQuery(STARTER_SCHEMA, { tasks: {} })).toEqual({
      tasks: { $: { limit: 50 } },
    });
  });

  it("accepts relationship labels and ids as filter keys", () => {
    expect(() =>
      normalizeDataQuery(STARTER_SCHEMA, {
        tasks: {
          $: {
            where: {
              note: "00000000-0000-4000-8000-000000000001",
              "note.tags.name": "work",
              id: { $in: ["00000000-0000-4000-8000-000000000002"] },
            },
          },
        },
      }),
    ).not.toThrow();
  });

  it.each([
    [{ missing: {} }, /unknown entity/],
    [{ notes: { missing: {} } }, /not a relation/],
    [{ notes: { tags: { $: { offset: 2 } } } }, /not allowed here/],
    [
      { notes: { $: { where: { title: { $gt: "A" } } } } },
      /requires an indexed field/,
    ],
    [
      { notes: { $: { where: { title: { $regex: "A" } } } } },
      /not a supported SuperQL operator/,
    ],
    [{ notes: { $: { limit: 101 } } }, /between 1 and 100/],
    [{ notes: { $: { order: { title: "asc" } } } }, /indexed field/],
    [{ notes: { $: { fields: ["nope"] } } }, /unknown field/],
    [{ tasks: { $: { where: { dueAt: "not a date" } } } }, /wrong value/],
    [{ tasks: { $: { where: { note: "not-a-uuid" } } } }, /must be a UUID/],
    [{ tasks: { $: { where: { "note.missing": 1 } } } }, /unknown field/],
  ])("rejects unsafe or invalid query shape %j", (query, message) => {
    expect(() => normalizeDataQuery(STARTER_SCHEMA, query)).toThrow(message);
    expect(() => normalizeDataQuery(STARTER_SCHEMA, query)).toThrow(HttpError);
  });

  it("resolves relations from either side", () => {
    expect(relation(STARTER_SCHEMA, "tasks", "note")).toMatchObject({
      target: "notes",
      has: "one",
      direction: "forward",
    });
    expect(relation(STARTER_SCHEMA, "notes", "tasks")).toMatchObject({
      target: "tasks",
      has: "many",
      direction: "reverse",
    });
    expect(relation(STARTER_SCHEMA, "notes", "note")).toBeUndefined();
  });
});
