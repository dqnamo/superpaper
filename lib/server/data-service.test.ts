import { describe, expect, it } from "vitest";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { HttpError } from "./control";
import { normalizeDataQuery, prepareDataTransaction } from "./data-service";

const NOTE_ID = "00000000-0000-4000-8000-000000000001";
const TAG_ID = "00000000-0000-4000-8000-000000000002";

describe("generic InstantQL queries", () => {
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
      /not a supported InstantQL operator/,
    ],
    [{ notes: { $: { limit: 101 } } }, /between 1 and 100/],
  ])("rejects unsafe or invalid query shapes", (query, message) => {
    expect(() => normalizeDataQuery(STARTER_SCHEMA, query)).toThrow(message);
  });
});

describe("generic atomic transactions", () => {
  it("generates IDs and resolves typed same-transaction references", () => {
    const prepared = prepareDataTransaction(
      STARTER_SCHEMA,
      {
        operations: [
          {
            action: "create",
            entity: "notes",
            ref: "note",
            data: {
              title: "Linked note",
              createdAt: "2026-08-10T12:00:00.000Z",
              updatedAt: "2026-08-10T12:00:00.000Z",
            },
          },
          {
            action: "create",
            entity: "tags",
            ref: "tag",
            data: {
              name: "work",
              createdAt: "2026-08-10T12:00:00.000Z",
            },
          },
          {
            action: "link",
            entity: "notes",
            id: "@note",
            label: "tags",
            targetIds: "@tag",
          },
          {
            action: "update",
            entity: "notes",
            id: "@note",
            data: { body: "ready" },
          },
        ],
      },
      (() => {
        const values = [NOTE_ID, TAG_ID];
        return () => values.shift() as string;
      })(),
    );

    expect(prepared.refs).toEqual({ note: NOTE_ID, tag: TAG_ID });
    expect(prepared.operations[2].id).toBe(NOTE_ID);
    expect(prepared.operations[2].targetIds).toEqual([TAG_ID]);
    expect(prepared.operations[0].data?.createdAt).toBeInstanceOf(Date);
  });

  it("requires confirmation only when a delete would be committed", () => {
    const deletion = {
      operations: [{ action: "delete", entity: "notes", id: NOTE_ID }],
    };
    expect(() => prepareDataTransaction(STARTER_SCHEMA, deletion)).toThrow(
      /confirm: true/,
    );
    expect(() =>
      prepareDataTransaction(STARTER_SCHEMA, { ...deletion, dryRun: true }),
    ).not.toThrow();
  });

  it("reports the exact invalid operation", () => {
    expect(() =>
      prepareDataTransaction(STARTER_SCHEMA, {
        operations: [
          {
            action: "update",
            entity: "notes",
            id: NOTE_ID,
            data: { imaginary: true },
          },
        ],
      }),
    ).toThrow(/Operation 0: Unknown field/);
  });

  it("does not allow a reference to stand in for the wrong entity type", () => {
    expect(() =>
      prepareDataTransaction(
        STARTER_SCHEMA,
        {
          operations: [
            {
              action: "create",
              entity: "tags",
              ref: "tag",
              data: { name: "work", createdAt: "2026-08-10" },
            },
            {
              action: "update",
              entity: "notes",
              id: "@tag",
              data: { title: "wrong" },
            },
          ],
        },
        () => TAG_ID,
      ),
    ).toThrow(/refers to tags, not notes/);
  });

  it("surfaces validation failures as caller errors", () => {
    try {
      prepareDataTransaction(STARTER_SCHEMA, {
        operations: [{ action: "delete", entity: "notes", id: "not-an-id" }],
        confirm: true,
      });
      throw new Error("expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).status).toBe(400);
    }
  });
});
