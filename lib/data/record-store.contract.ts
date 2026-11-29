import { describe, expect, it } from "vitest";
import type { HttpError } from "@/lib/errors";
import type { FieldSpec, SchemaSpec } from "@/lib/schema/spec";
import { linkRowId } from "./ids";
import type { TransactionOperation } from "./spec";
import type { TransactionResult } from "./transaction";

/**
 * Behaviour every RecordStore must share, run against the in-memory store
 * (transaction.test.ts) and the Durable Object SQLite store
 * (workers/workspace/test/record-store.test.ts).
 */

export function field(
  name: string,
  type: FieldSpec["type"] = "string",
  extra: Partial<FieldSpec> = {},
): FieldSpec {
  return {
    name,
    type,
    optional: false,
    indexed: false,
    unique: false,
    ...extra,
  };
}

/**
 * - people.handle is unique.
 * - A project's tasks are deleted with it (tasks side is onDelete: cascade),
 *   and every task needs a project.
 * - A comment needs its task, but nothing cascades to comments.
 * - people.desk ↔ desks.occupant is has-one on both sides.
 */
export const SCHEMA: SchemaSpec = {
  entities: [
    {
      name: "people",
      fields: [
        field("handle", "string", { indexed: true, unique: true }),
        field("name", "string", { optional: true }),
        field("settings", "json", { optional: true }),
      ],
    },
    { name: "projects", fields: [field("title")] },
    {
      name: "tasks",
      fields: [field("title"), field("dueAt", "date", { optional: true })],
    },
    { name: "comments", fields: [field("body")] },
    { name: "desks", fields: [field("label")] },
  ],
  links: [
    {
      name: "projectTasks",
      forward: {
        entity: "tasks",
        label: "project",
        has: "one",
        required: true,
        onDelete: "cascade",
      },
      reverse: { entity: "projects", label: "tasks", has: "many" },
    },
    {
      name: "taskAssignee",
      forward: { entity: "tasks", label: "assignee", has: "one" },
      reverse: { entity: "people", label: "assigned", has: "many" },
    },
    {
      name: "taskComments",
      forward: {
        entity: "comments",
        label: "task",
        has: "one",
        required: true,
      },
      reverse: { entity: "tasks", label: "comments", has: "many" },
    },
    {
      name: "personDesk",
      forward: { entity: "people", label: "desk", has: "one" },
      reverse: { entity: "desks", label: "occupant", has: "one" },
    },
  ],
};

/**
 * A store under test. `transact` prepares and applies operations against
 * SCHEMA and must roll back everything on failure. The read helpers are
 * synchronous views of the committed state.
 */
export interface ContractStore {
  transact(operations: TransactionOperation[]): Promise<TransactionResult[]>;
  records: { has(id: string): boolean; readonly size: number };
  links: { has(id: string): boolean };
  data(id: string): Record<string, unknown> | undefined;
  linked(link: string): string[][];
  /** Deletes every link without going through a transaction. */
  breakLinks(): Promise<void>;
}

let counter = 0;
export function uuid() {
  counter += 1;
  return `00000000-0000-4000-8000-${counter.toString().padStart(12, "0")}`;
}

export function describeRecordStore(
  makeStore: () => ContractStore | Promise<ContractStore>,
) {
  async function seed() {
    const store = await makeStore();
    const ids = {
      alice: uuid(),
      bob: uuid(),
      project: uuid(),
      task: uuid(),
      comment: uuid(),
      desk1: uuid(),
      desk2: uuid(),
    };
    await store.transact([
      {
        action: "create",
        entity: "people",
        id: ids.alice,
        data: { handle: "alice", name: "Alice" },
      },
      {
        action: "create",
        entity: "people",
        id: ids.bob,
        data: { handle: "bob" },
      },
      {
        action: "create",
        entity: "projects",
        id: ids.project,
        data: { title: "Launch" },
      },
      {
        action: "create",
        entity: "tasks",
        id: ids.task,
        data: { title: "Ship" },
      },
      {
        action: "link",
        entity: "tasks",
        id: ids.task,
        label: "project",
        targetIds: ids.project,
      },
      {
        action: "create",
        entity: "comments",
        id: ids.comment,
        data: { body: "Soon" },
      },
      {
        action: "link",
        entity: "comments",
        id: ids.comment,
        label: "task",
        targetIds: ids.task,
      },
      {
        action: "create",
        entity: "desks",
        id: ids.desk1,
        data: { label: "1" },
      },
      {
        action: "create",
        entity: "desks",
        id: ids.desk2,
        data: { label: "2" },
      },
    ]);
    return { store, ids };
  }

  async function rejection(promise: Promise<unknown>) {
    try {
      await promise;
    } catch (error) {
      return error as HttpError;
    }
    throw new Error("Expected the transaction to fail.");
  }

  describe("applyOperations", () => {
    describe("record writes", () => {
      it("creates records with the given data and reports results", async () => {
        const store = await makeStore();
        const id = uuid();
        const results = await store.transact([
          {
            action: "create",
            entity: "tasks",
            id,
            data: { title: "Orphan", dueAt: "2026-01-01" },
          },
          {
            action: "create",
            entity: "projects",
            id: uuid(),
            ref: "p",
            data: { title: "P" },
          },
          {
            action: "link",
            entity: "tasks",
            id,
            label: "project",
            targetIds: "@p",
          },
        ]);
        expect(results.map((result) => result.action)).toEqual([
          "create",
          "create",
          "link",
        ]);
        expect(store.data(id)).toEqual({
          title: "Orphan",
          dueAt: "2026-01-01T00:00:00.000Z",
        });
      });

      it("refuses to create a record over an existing id", async () => {
        const { store, ids } = await seed();
        const error = await rejection(
          store.transact([
            {
              action: "create",
              entity: "people",
              id: ids.alice,
              data: { handle: "again" },
            },
          ]),
        );
        expect(error.status).toBe(409);
        expect(store.data(ids.alice)).toMatchObject({ handle: "alice" });
      });

      it("updates by replacing fields and clears fields set to null", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "update",
            entity: "people",
            id: ids.alice,
            data: { name: null, settings: { theme: "dark", font: "serif" } },
          },
        ]);
        expect(store.data(ids.alice)).toEqual({
          handle: "alice",
          settings: { theme: "dark", font: "serif" },
        });
        await store.transact([
          {
            action: "update",
            entity: "people",
            id: ids.alice,
            data: { settings: { theme: "light" } },
          },
        ]);
        expect(store.data(ids.alice)?.settings).toEqual({ theme: "light" });
      });

      it("merges nested JSON and removes keys set to null", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "update",
            entity: "people",
            id: ids.alice,
            data: {
              settings: { theme: "dark", font: "serif", panes: { left: 1 } },
            },
          },
          {
            action: "merge",
            entity: "people",
            id: ids.alice,
            data: { settings: { font: null, panes: { right: 2 } } },
          },
        ]);
        expect(store.data(ids.alice)?.settings).toEqual({
          theme: "dark",
          panes: { left: 1, right: 2 },
        });
      });

      it("fails to update a record that does not exist or is another entity", async () => {
        const { store, ids } = await seed();
        expect(
          (
            await rejection(
              store.transact([
                {
                  action: "update",
                  entity: "people",
                  id: uuid(),
                  data: { name: "x" },
                },
              ]),
            )
          ).status,
        ).toBe(404);
        expect(
          (
            await rejection(
              store.transact([
                {
                  action: "update",
                  entity: "projects",
                  id: ids.alice,
                  data: { title: "x" },
                },
              ]),
            )
          ).status,
        ).toBe(404);
        expect(store.data(ids.alice)).toEqual({
          handle: "alice",
          name: "Alice",
        });
      });

      it("upserts by creating or patching", async () => {
        const { store, ids } = await seed();
        const id = uuid();
        await store.transact([
          { action: "upsert", entity: "people", id, data: { handle: "carol" } },
          {
            action: "upsert",
            entity: "people",
            id: ids.alice,
            data: { name: "Alicia" },
          },
        ]);
        expect(store.data(id)).toEqual({ handle: "carol" });
        expect(store.data(ids.alice)).toEqual({
          handle: "alice",
          name: "Alicia",
        });
      });

      it("refuses an upsert that would create an incomplete record or change entity", async () => {
        const { store, ids } = await seed();
        expect(
          (
            await rejection(
              store.transact([
                {
                  action: "upsert",
                  entity: "people",
                  id: uuid(),
                  data: { name: "No handle" },
                },
              ]),
            )
          ).message,
        ).toMatch(/handle is required/);
        expect(
          (
            await rejection(
              store.transact([
                {
                  action: "upsert",
                  entity: "projects",
                  id: ids.alice,
                  data: { title: "x" },
                },
              ]),
            )
          ).status,
        ).toBe(409);
      });

      it("deletes records and their links, and ignores missing ones", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "assignee",
            targetIds: ids.alice,
          },
        ]);
        await store.transact([
          { action: "delete", entity: "people", id: ids.alice },
          { action: "delete", entity: "people", id: uuid() },
          // Wrong entity: a no-op, not a delete.
          { action: "delete", entity: "projects", id: ids.bob },
        ]);
        expect(store.records.has(ids.alice)).toBe(false);
        expect(store.records.has(ids.bob)).toBe(true);
        expect(store.linked("taskAssignee")).toEqual([]);
        expect(store.records.has(ids.task)).toBe(true);
      });
    });

    describe("links", () => {
      it("links and unlinks in either direction without duplicating rows", async () => {
        const { store, ids } = await seed();
        const task2 = uuid();
        await store.transact([
          {
            action: "create",
            entity: "tasks",
            id: task2,
            data: { title: "2" },
          },
          {
            action: "link",
            entity: "projects",
            id: ids.project,
            label: "tasks",
            targetIds: [task2],
          },
          {
            action: "link",
            entity: "people",
            id: ids.alice,
            label: "assigned",
            targetIds: [ids.task, task2],
          },
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "assignee",
            targetIds: ids.alice,
          },
        ]);
        expect(store.linked("projectTasks")).toEqual(
          expect.arrayContaining([
            [ids.task, ids.project],
            [task2, ids.project],
          ]),
        );
        expect(store.linked("taskAssignee")).toHaveLength(2);
        expect(
          store.links.has(linkRowId("taskAssignee", ids.task, ids.alice)),
        ).toBe(true);

        await store.transact([
          {
            action: "unlink",
            entity: "people",
            id: ids.alice,
            label: "assigned",
            targetIds: ids.task,
          },
        ]);
        expect(store.linked("taskAssignee")).toEqual([[task2, ids.alice]]);
      });

      it("fails to link to a missing record or the wrong entity", async () => {
        const { store, ids } = await seed();
        for (const target of [uuid(), ids.project]) {
          const error = await rejection(
            store.transact([
              {
                action: "link",
                entity: "tasks",
                id: ids.task,
                label: "assignee",
                targetIds: target,
              },
            ]),
          );
          expect(error.status).toBe(404);
        }
        expect(store.linked("taskAssignee")).toEqual([]);
      });

      it("replaces the previous link on a has-one side", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "assignee",
            targetIds: ids.alice,
          },
        ]);
        await store.transact([
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "assignee",
            targetIds: ids.bob,
          },
        ]);
        expect(store.linked("taskAssignee")).toEqual([[ids.task, ids.bob]]);

        // The same through the reverse (has-many) label.
        await store.transact([
          {
            action: "link",
            entity: "people",
            id: ids.alice,
            label: "assigned",
            targetIds: ids.task,
          },
        ]);
        expect(store.linked("taskAssignee")).toEqual([[ids.task, ids.alice]]);
      });

      it("keeps one-to-one links one-to-one on both sides", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "link",
            entity: "people",
            id: ids.alice,
            label: "desk",
            targetIds: ids.desk1,
          },
        ]);
        // Bob takes Alice's desk: Alice loses it.
        await store.transact([
          {
            action: "link",
            entity: "desks",
            id: ids.desk1,
            label: "occupant",
            targetIds: ids.bob,
          },
        ]);
        expect(store.linked("personDesk")).toEqual([[ids.bob, ids.desk1]]);
        // Bob moves to desk 2: desk 1 is free.
        await store.transact([
          {
            action: "link",
            entity: "people",
            id: ids.bob,
            label: "desk",
            targetIds: ids.desk2,
          },
        ]);
        expect(store.linked("personDesk")).toEqual([[ids.bob, ids.desk2]]);
        // Relinking the same pair is a no-op.
        await store.transact([
          {
            action: "link",
            entity: "people",
            id: ids.bob,
            label: "desk",
            targetIds: ids.desk2,
          },
        ]);
        expect(store.linked("personDesk")).toEqual([[ids.bob, ids.desk2]]);
      });
    });

    describe("onDelete cascade", () => {
      it("deletes the cascading side when the record on the other side is deleted", async () => {
        const { store, ids } = await seed();
        // The comment requires its task, so it must go in the same transaction.
        await store.transact([
          { action: "delete", entity: "comments", id: ids.comment },
          { action: "delete", entity: "projects", id: ids.project },
        ]);
        expect(store.records.has(ids.project)).toBe(false);
        expect(store.records.has(ids.task)).toBe(false);
        expect(store.linked("projectTasks")).toEqual([]);
        expect(store.records.has(ids.alice)).toBe(true);
      });

      it("does not cascade the other way", async () => {
        const { store, ids } = await seed();
        await store.transact([
          { action: "delete", entity: "comments", id: ids.comment },
          { action: "delete", entity: "tasks", id: ids.task },
        ]);
        expect(store.records.has(ids.task)).toBe(false);
        expect(store.records.has(ids.project)).toBe(true);
      });

      it("does not cascade along links without onDelete", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "assignee",
            targetIds: ids.alice,
          },
          {
            action: "link",
            entity: "people",
            id: ids.alice,
            label: "desk",
            targetIds: ids.desk1,
          },
        ]);
        await store.transact([
          { action: "delete", entity: "people", id: ids.alice },
        ]);
        expect(store.records.has(ids.task)).toBe(true);
        expect(store.records.has(ids.desk1)).toBe(true);
        expect(store.linked("personDesk")).toEqual([]);
      });

      it("rolls back a cascade that would orphan a required link", async () => {
        const { store, ids } = await seed();
        // Deleting the project cascades to the task. Comments don't cascade
        // from tasks, so the comment would be left without its required task.
        const error = await rejection(
          store.transact([
            { action: "delete", entity: "projects", id: ids.project },
          ]),
        );
        expect(error.status).toBe(400);
        expect(error.message).toMatch(/must be linked through task/);
        expect(store.records.has(ids.project)).toBe(true);
        expect(store.records.has(ids.task)).toBe(true);
      });
    });

    describe("unique fields", () => {
      it("rejects a duplicate on create and update", async () => {
        const { store, ids } = await seed();
        const created = await rejection(
          store.transact([
            {
              action: "create",
              entity: "people",
              id: uuid(),
              data: { handle: "alice" },
            },
          ]),
        );
        expect(created.status).toBe(409);
        expect(created.message).toMatch(/handle = "alice"/);
        const updated = await rejection(
          store.transact([
            {
              action: "update",
              entity: "people",
              id: ids.bob,
              data: { handle: "alice" },
            },
          ]),
        );
        expect(updated.status).toBe(409);
        expect(store.data(ids.bob)?.handle).toBe("bob");
      });

      it("rejects two new records with the same value in one transaction", async () => {
        const store = await makeStore();
        const error = await rejection(
          store.transact([
            {
              action: "create",
              entity: "people",
              id: uuid(),
              data: { handle: "x" },
            },
            {
              action: "create",
              entity: "people",
              id: uuid(),
              data: { handle: "x" },
            },
          ]),
        );
        expect(error.status).toBe(409);
        expect(store.records.size).toBe(0);
      });

      it("allows swapping values within one transaction", async () => {
        const { store, ids } = await seed();
        await store.transact([
          {
            action: "update",
            entity: "people",
            id: ids.alice,
            data: { handle: "bob" },
          },
          {
            action: "update",
            entity: "people",
            id: ids.bob,
            data: { handle: "alice" },
          },
        ]);
        expect(store.data(ids.alice)?.handle).toBe("bob");
        expect(store.data(ids.bob)?.handle).toBe("alice");
      });

      it("allows reusing a value freed by a delete in the same transaction", async () => {
        const { store, ids } = await seed();
        await store.transact([
          { action: "delete", entity: "people", id: ids.alice },
          {
            action: "update",
            entity: "people",
            id: ids.bob,
            data: { handle: "alice" },
          },
        ]);
        expect(store.data(ids.bob)?.handle).toBe("alice");
      });
    });

    describe("required links", () => {
      it("rejects a new record without its required link", async () => {
        const store = await makeStore();
        const error = await rejection(
          store.transact([
            {
              action: "create",
              entity: "tasks",
              id: uuid(),
              data: { title: "x" },
            },
          ]),
        );
        expect(error.status).toBe(400);
        expect(error.message).toMatch(/must be linked through project/);
        expect(store.records.size).toBe(0);
      });

      it("rejects unlinking a required link", async () => {
        const { store, ids } = await seed();
        await expect(
          store.transact([
            {
              action: "unlink",
              entity: "tasks",
              id: ids.task,
              label: "project",
              targetIds: ids.project,
            },
          ]),
        ).rejects.toThrow(/must be linked through project/);
        expect(store.linked("projectTasks")).toEqual([[ids.task, ids.project]]);
      });

      it("allows moving a required link to another record", async () => {
        const { store, ids } = await seed();
        const other = uuid();
        await store.transact([
          {
            action: "create",
            entity: "projects",
            id: other,
            data: { title: "B" },
          },
          {
            action: "link",
            entity: "tasks",
            id: ids.task,
            label: "project",
            targetIds: other,
          },
        ]);
        expect(store.linked("projectTasks")).toEqual([[ids.task, other]]);
      });

      it("rejects deleting the record a non-cascading required link points to", async () => {
        const { store, ids } = await seed();
        await expect(
          store.transact([{ action: "delete", entity: "tasks", id: ids.task }]),
        ).rejects.toThrow(/comments .* must be linked through task/);
        expect(store.records.has(ids.task)).toBe(true);
      });

      it("does not check records the transaction did not touch", async () => {
        const { store, ids } = await seed();
        // Break the invariant behind the store's back.
        await store.breakLinks();
        await store.transact([
          {
            action: "update",
            entity: "people",
            id: ids.alice,
            data: { name: "A" },
          },
        ]);
        expect(store.data(ids.alice)?.name).toBe("A");
      });
    });
  });
}
