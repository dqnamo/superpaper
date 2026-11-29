import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/errors";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import {
  type ContractStore,
  describeRecordStore,
  SCHEMA,
} from "./record-store.contract";
import type { TransactionOperation } from "./spec";
import {
  applyOperations,
  prepareDataTransaction,
  prepareOperations,
  type RecordStore,
  type StoreLink,
  type StoreRecord,
} from "./transaction";

const NOTE_ID = "00000000-0000-4000-8000-000000000001";
const TAG_ID = "00000000-0000-4000-8000-000000000002";

/** An in-memory RecordStore whose `transact` rolls back on failure. */
class MemoryStore implements RecordStore, ContractStore {
  records = new Map<string, StoreRecord>();
  links = new Map<string, StoreLink>();

  async getRecord(id: string) {
    const record = this.records.get(id);
    return record && structuredClone(record);
  }
  async recordsOf(entity: string) {
    return [...this.records.values()]
      .filter((record) => record.entity === entity)
      .map((record) => structuredClone(record));
  }
  async insertRecord(record: StoreRecord) {
    if (this.records.has(record.id)) throw new Error("duplicate id");
    this.records.set(record.id, structuredClone(record));
  }
  async updateRecord(id: string, data: Record<string, unknown>) {
    const record = this.records.get(id);
    if (record) record.data = structuredClone(data);
  }
  async deleteRecord(id: string) {
    this.records.delete(id);
    // Like the Postgres foreign keys.
    for (const [linkId, link] of this.links) {
      if (link.sourceId === id || link.targetId === id)
        this.links.delete(linkId);
    }
  }
  async linksFrom(link: string, sourceId: string) {
    return [...this.links.values()].filter(
      (row) => row.link === link && row.sourceId === sourceId,
    );
  }
  async linksTo(link: string, targetId: string) {
    return [...this.links.values()].filter(
      (row) => row.link === link && row.targetId === targetId,
    );
  }
  async insertLink(link: StoreLink) {
    if (this.links.has(link.id)) throw new Error("duplicate link");
    this.links.set(link.id, { ...link });
  }
  async deleteLink(id: string) {
    this.links.delete(id);
  }

  async transact(operations: TransactionOperation[], schema = SCHEMA) {
    const snapshot = {
      records: structuredClone(this.records),
      links: structuredClone(this.links),
    };
    try {
      const prepared = prepareOperations(schema, operations);
      return await applyOperations(schema, this, prepared.operations);
    } catch (error) {
      this.records = snapshot.records;
      this.links = snapshot.links;
      throw error;
    }
  }

  data(id: string) {
    return this.records.get(id)?.data;
  }

  async breakLinks() {
    this.links.clear();
  }

  linked(link: string) {
    return [...this.links.values()]
      .filter((row) => row.link === link)
      .map((row) => [row.sourceId, row.targetId]);
  }
}

describe("prepareDataTransaction", () => {
  it("generates IDs and resolves typed same-transaction references", () => {
    const values = [NOTE_ID, TAG_ID];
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
            data: { name: "work", createdAt: "2026-08-10T12:00:00.000Z" },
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
      () => values.shift() as string,
    );

    expect(prepared.dryRun).toBe(false);
    expect(prepared.refs).toEqual({ note: NOTE_ID, tag: TAG_ID });
    expect(prepared.operations.map((operation) => operation.id)).toEqual([
      NOTE_ID,
      TAG_ID,
      NOTE_ID,
      NOTE_ID,
    ]);
    expect(prepared.operations[2].targetIds).toEqual([TAG_ID]);
    expect(prepared.operations[2].relation).toMatchObject({
      target: "tags",
      direction: "forward",
    });
    // Dates are stored as ISO strings.
    expect(prepared.operations[0].data?.createdAt).toBe(
      "2026-08-10T12:00:00.000Z",
    );
    expect(prepared.operations[3].data).toEqual({ body: "ready" });
  });

  it("keeps explicit create ids and normalizes date inputs", () => {
    const prepared = prepareDataTransaction(STARTER_SCHEMA, {
      operations: [
        {
          action: "create",
          entity: "tags",
          id: TAG_ID,
          data: { name: "x", createdAt: Date.UTC(2026, 0, 2) },
        },
      ],
    });
    expect(prepared.operations[0]).toMatchObject({
      id: TAG_ID,
      data: { name: "x", createdAt: "2026-01-02T00:00:00.000Z" },
    });
  });

  it("requires confirmation only when a delete would be committed", () => {
    const deletion = {
      operations: [{ action: "delete", entity: "notes", id: NOTE_ID }],
    };
    expect(() => prepareDataTransaction(STARTER_SCHEMA, deletion)).toThrow(
      /confirm: true/,
    );
    expect(
      prepareDataTransaction(STARTER_SCHEMA, { ...deletion, dryRun: true })
        .dryRun,
    ).toBe(true);
    expect(() =>
      prepareDataTransaction(STARTER_SCHEMA, { ...deletion, confirm: true }),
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
            data: { body: "" },
          },
          {
            action: "update",
            entity: "notes",
            id: NOTE_ID,
            data: { imaginary: true },
          },
        ],
      }),
    ).toThrow(/Operation 1: Unknown field/);
  });

  it.each([
    [
      { action: "create", entity: "tags", data: { name: "x" } },
      /createdAt is required/,
    ],
    [
      {
        action: "create",
        entity: "tags",
        data: { name: 1, createdAt: "2026-01-01" },
      },
      /must be text/,
    ],
    [
      {
        action: "create",
        entity: "tags",
        data: { name: "x", createdAt: "someday" },
      },
      /must be a date/,
    ],
    [
      { action: "update", entity: "notes", id: NOTE_ID, data: {} },
      /at least one field/,
    ],
    [
      { action: "update", entity: "notes", id: NOTE_ID, data: { title: null } },
      /title is required/,
    ],
    [
      {
        action: "link",
        entity: "notes",
        id: NOTE_ID,
        label: "nope",
        targetIds: TAG_ID,
      },
      /Unknown relation/,
    ],
    [
      {
        action: "link",
        entity: "tasks",
        id: NOTE_ID,
        label: "note",
        targetIds: [NOTE_ID, TAG_ID],
      },
      /accepts only one target/,
    ],
    [
      {
        action: "link",
        entity: "notes",
        id: NOTE_ID,
        label: "tags",
        targetIds: "@missing",
      },
      /unknown reference @missing/,
    ],
    [
      { action: "update", entity: "missing", id: NOTE_ID, data: { a: 1 } },
      /unknown entity/,
    ],
  ])("rejects invalid operation %j", (operation, message) => {
    expect(() =>
      prepareDataTransaction(STARTER_SCHEMA, { operations: [operation] }),
    ).toThrow(message);
  });

  it("clears optional fields with null in partial writes", () => {
    const prepared = prepareDataTransaction(STARTER_SCHEMA, {
      operations: [
        {
          action: "update",
          entity: "notes",
          id: NOTE_ID,
          data: { body: null },
        },
      ],
    });
    expect(prepared.operations[0].data).toEqual({ body: null });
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

  it("rejects duplicate refs", () => {
    expect(() =>
      prepareDataTransaction(STARTER_SCHEMA, {
        operations: [
          {
            action: "create",
            entity: "tags",
            ref: "tag",
            data: { name: "a", createdAt: "2026-08-10" },
          },
          {
            action: "create",
            entity: "tags",
            ref: "tag",
            data: { name: "b", createdAt: "2026-08-10" },
          },
        ],
      }),
    ).toThrow(/duplicate ref tag/);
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

describeRecordStore(() => new MemoryStore());
