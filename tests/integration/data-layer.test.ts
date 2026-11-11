import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SchemaSpec } from "../../lib/schema/spec";
import {
  createSession,
  deleteSession,
  sendSignInCode,
  verifySessionToken,
  verifySignInCode,
} from "../../lib/server/auth";
import { requireUser } from "../../lib/server/control";
import { queryData, transactData } from "../../lib/server/data-service";
import { sql } from "../../lib/server/db";
import {
  applySchemaPlan,
  createSchemaPlan,
  getLiveSchema,
} from "../../lib/server/schema-service";
import {
  createView,
  deleteView,
  getView,
  listViews,
  runView,
  updateView,
} from "../../lib/server/view-service";
import { zeroDb } from "../../lib/server/zero";
import { runTransact } from "../../lib/zero/mutators";
import { createTestDatabase, testDatabaseUrl, useTestEnv } from "./database";

const emailed = vi.hoisted(() => new Map<string, string>());

vi.mock("../../lib/server/email", () => ({
  sendSignInCodeEmail: async (email: string, code: string) => {
    emailed.set(email, code);
  },
}));

const NOW = "2026-08-10T12:00:00.000Z";

describe.skipIf(!testDatabaseUrl)("data layer on Postgres", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const database = await createTestDatabase();
    drop = database.drop;
    useTestEnv(database.url);
  });

  afterAll(async () => {
    await drop?.();
  });

  /** Signs a new person in through the emailed-code flow. */
  async function signUp() {
    const email = `${randomUUID()}@superpaper.test`;
    await sendSignInCode(email);
    const { user } = await verifySignInCode(email, emailed.get(email));
    return user.id;
  }

  async function createTask(
    userId: string,
    data: Record<string, unknown> = {},
  ) {
    const { refs } = await transactData(userId, {
      operations: [
        {
          action: "create",
          entity: "tasks",
          ref: "task",
          data: {
            title: "Task",
            status: "todo",
            createdAt: NOW,
            updatedAt: NOW,
            ...data,
          },
        },
      ],
    });
    return refs.task;
  }

  async function recordRow(id: string) {
    const [row] = await sql()<
      { user_id: string; entity: string; data: Record<string, unknown> }[]
    >`select user_id, entity, data from records where id = ${id}`;
    return row;
  }

  async function plan(
    userId: string,
    change: (schema: SchemaSpec) => void,
    renames: unknown = [],
  ) {
    const schema = structuredClone(await getLiveSchema(userId));
    change(schema);
    return createSchemaPlan(userId, schema, renames);
  }

  function tasksEntity(schema: SchemaSpec) {
    const entity = schema.entities.find((item) => item.name === "tasks");
    if (!entity) throw new Error("no tasks entity");
    return entity;
  }

  describe("sign-in", () => {
    it("creates the account and its workspace from an emailed code", async () => {
      const email = `${randomUUID()}@Superpaper.test`;
      await expect(sendSignInCode(`  ${email} `)).resolves.toEqual({
        sent: true,
      });
      const normalized = email.toLowerCase();
      const code = emailed.get(normalized) as string;
      expect(code).toMatch(/^\d{6}$/);

      const [stored] = await sql()`
        select code_hash from auth_codes where email = ${normalized}`;
      expect(stored.code_hash).not.toContain(code);

      const wrong = code === "000000" ? "111111" : "000000";
      await expect(verifySignInCode(normalized, wrong)).rejects.toMatchObject({
        status: 401,
      });

      const { user, created } = await verifySignInCode(email, code);
      expect(created).toBe(true);
      expect(user.email).toBe(normalized);
      const [workspace] = await sql()`
        select spec from user_schemas where user_id = ${user.id}`;
      expect(
        (workspace.spec as SchemaSpec).entities.map((entity) => entity.name),
      ).toEqual(["notes", "tags", "tasks"]);

      // A code works once.
      await expect(verifySignInCode(email, code)).rejects.toMatchObject({
        status: 401,
      });

      // Signing in again finds the same account.
      await sendSignInCode(email);
      const again = await verifySignInCode(email, emailed.get(normalized));
      expect(again).toEqual({ user, created: false });
    });

    it("locks a code after too many wrong attempts", async () => {
      const email = `${randomUUID()}@superpaper.test`;
      await sendSignInCode(email);
      const code = emailed.get(email) as string;
      const wrong = code === "000000" ? "111111" : "000000";
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await expect(verifySignInCode(email, wrong)).rejects.toMatchObject({
          status: 401,
        });
      }
      await expect(verifySignInCode(email, code)).rejects.toMatchObject({
        status: 401,
      });
    });

    it("rate limits codes per address and rejects malformed input", async () => {
      const email = `${randomUUID()}@superpaper.test`;
      for (let sent = 0; sent < 5; sent += 1) await sendSignInCode(email);
      await expect(sendSignInCode(email)).rejects.toMatchObject({
        status: 429,
      });
      await expect(sendSignInCode("not-an-email")).rejects.toMatchObject({
        status: 400,
      });
      await expect(verifySignInCode(email, "12ab")).rejects.toMatchObject({
        status: 400,
      });
    });

    it("issues, verifies and revokes bearer sessions", async () => {
      const userId = await signUp();
      const token = await createSession(userId);
      expect(token).toMatch(/^sps_/);
      const [stored] = await sql()`
        select token_hash from sessions where user_id = ${userId}`;
      expect(stored.token_hash).not.toContain(token.slice(4));

      await expect(verifySessionToken(token)).resolves.toMatchObject({
        id: userId,
      });
      await expect(
        requireUser(
          new Request("http://localhost/api", {
            headers: { authorization: `Bearer ${token}` },
          }),
        ),
      ).resolves.toMatchObject({ id: userId });
      await expect(verifySessionToken("sps_unknown")).resolves.toBeUndefined();
      await expect(
        verifySessionToken("not-a-session"),
      ).resolves.toBeUndefined();

      await deleteSession(token);
      await expect(verifySessionToken(token)).resolves.toBeUndefined();
      await expect(
        requireUser(
          new Request("http://localhost/api", {
            headers: { authorization: `Bearer ${token}` },
          }),
        ),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("rejects expired sessions", async () => {
      const userId = await signUp();
      const token = await createSession(userId);
      await sql()`update sessions set expires_at = now() - interval '1 second'
                  where user_id = ${userId}`;
      await expect(verifySessionToken(token)).resolves.toBeUndefined();
    });
  });

  describe("transactions and queries", () => {
    it("round-trips records, links and @refs", async () => {
      const userId = await signUp();
      const result = await transactData(userId, {
        operations: [
          {
            action: "create",
            entity: "notes",
            ref: "note",
            data: { title: "Plan", createdAt: NOW, updatedAt: NOW },
          },
          {
            action: "create",
            entity: "tags",
            ref: "work",
            data: { name: "work", createdAt: NOW },
          },
          {
            action: "create",
            entity: "tasks",
            ref: "task",
            data: {
              title: "Write it",
              status: "todo",
              dueAt: "2026-08-12",
              createdAt: NOW,
              updatedAt: NOW,
            },
          },
          {
            action: "link",
            entity: "tasks",
            id: "@task",
            label: "note",
            targetIds: "@note",
          },
          {
            action: "link",
            entity: "notes",
            id: "@note",
            label: "tags",
            targetIds: ["@work"],
          },
        ],
      });
      expect(result.committed).toBe(true);
      expect(Object.keys(result.refs).sort()).toEqual(["note", "task", "work"]);
      expect(result.results.map((item) => item.action)).toEqual([
        "create",
        "create",
        "create",
        "link",
        "link",
      ]);

      const { data } = await queryData(userId, {
        tasks: {
          $: { where: { "note.tags.name": "work" } },
          note: { tags: { $: { fields: ["name"] } } },
        },
      });
      expect(data.tasks).toEqual([
        {
          id: result.refs.task,
          title: "Write it",
          status: "todo",
          dueAt: new Date("2026-08-12T00:00:00.000Z"),
          createdAt: new Date(NOW),
          updatedAt: new Date(NOW),
          note: {
            id: result.refs.note,
            title: "Plan",
            createdAt: new Date(NOW),
            updatedAt: new Date(NOW),
            tags: [{ id: result.refs.work, name: "work" }],
          },
        },
      ]);

      const [link] = await sql()`
        select id, link, source_id, target_id, user_id from record_links
        where source_id = ${result.refs.task}`;
      expect(link).toEqual({
        id: `${result.refs.task}:taskNote:${result.refs.note}`,
        link: "taskNote",
        source_id: result.refs.task,
        target_id: result.refs.note,
        user_id: userId,
      });

      // Update, merge-clear, unlink, delete.
      await transactData(userId, {
        operations: [
          {
            action: "update",
            entity: "tasks",
            id: result.refs.task,
            data: { status: "done", dueAt: null },
          },
          {
            action: "unlink",
            entity: "notes",
            id: result.refs.note,
            label: "tags",
            targetIds: result.refs.work,
          },
        ],
      });
      const after = await queryData(userId, {
        tasks: { $: { fields: ["status", "dueAt"] } },
        notes: { tags: {} },
      });
      expect(after.data.tasks).toEqual([
        { id: result.refs.task, status: "done" },
      ]);
      expect(after.data.notes[0].tags).toEqual([]);

      await transactData(userId, {
        operations: [
          { action: "delete", entity: "notes", id: result.refs.note },
        ],
        confirm: true,
      });
      const final = await queryData(userId, { tasks: { note: {} }, notes: {} });
      expect(final.data.notes).toEqual([]);
      expect(final.data.tasks[0]).not.toHaveProperty("note");
      const links = await sql()`
        select 1 from record_links where user_id = ${userId}`;
      expect(links).toHaveLength(0);
    });

    it("commits nothing on a dry run or when any operation fails", async () => {
      const userId = await signUp();
      const dry = await transactData(userId, {
        dryRun: true,
        operations: [
          {
            action: "create",
            entity: "tags",
            ref: "tag",
            data: { name: "dry", createdAt: NOW },
          },
        ],
      });
      expect(dry).toMatchObject({ committed: false, dryRun: true });
      await expect(
        transactData(userId, {
          operations: [
            {
              action: "create",
              entity: "tags",
              data: { name: "dup", createdAt: NOW },
            },
            {
              action: "create",
              entity: "tags",
              data: { name: "dup", createdAt: NOW },
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        transactData(userId, {
          operations: [
            {
              action: "create",
              entity: "tags",
              data: { name: "ok", createdAt: NOW },
            },
            {
              action: "update",
              entity: "tasks",
              id: randomUUID(),
              data: { title: "missing" },
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 404 });
      const rows = await sql()`select 1 from records where user_id = ${userId}`;
      expect(rows).toHaveLength(0);
    });

    it("rejects invalid queries as caller errors", async () => {
      const userId = await signUp();
      await expect(queryData(userId, { missing: {} })).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        transactData(userId, { operations: [] }),
      ).rejects.toBeInstanceOf(Error);
    });
  });

  describe("cross-user isolation", () => {
    async function twoUsers() {
      const alice = await signUp();
      const bob = await signUp();
      const created = await transactData(alice, {
        operations: [
          {
            action: "create",
            entity: "tasks",
            ref: "task",
            data: {
              title: "Alice's task",
              status: "todo",
              createdAt: NOW,
              updatedAt: NOW,
            },
          },
          {
            action: "create",
            entity: "tags",
            ref: "tag",
            data: { name: "private", createdAt: NOW },
          },
          {
            action: "link",
            entity: "tasks",
            id: "@task",
            label: "tags",
            targetIds: "@tag",
          },
        ],
      });
      const bobs = await transactData(bob, {
        operations: [
          {
            action: "create",
            entity: "tasks",
            ref: "task",
            data: {
              title: "Bob's task",
              status: "todo",
              createdAt: NOW,
              updatedAt: NOW,
            },
          },
        ],
      });
      return {
        alice,
        bob,
        task: created.refs.task,
        tag: created.refs.tag,
        bobTask: bobs.refs.task,
      };
    }

    async function expectAliceUntouched(
      alice: string,
      task: string,
      tag: string,
    ) {
      expect(await recordRow(task)).toEqual({
        user_id: alice,
        entity: "tasks",
        data: {
          title: "Alice's task",
          status: "todo",
          createdAt: NOW,
          updatedAt: NOW,
        },
      });
      expect(await recordRow(tag)).toMatchObject({ user_id: alice });
      const { data } = await queryData(alice, { tasks: { tags: {} } });
      expect(data.tasks).toHaveLength(1);
      expect(data.tasks[0].tags).toEqual([
        { id: tag, name: "private", createdAt: new Date(NOW) },
      ]);
    }

    it("can't read another person's records", async () => {
      const { alice, bob, task, tag } = await twoUsers();
      const { data } = await queryData(bob, {
        tasks: { $: { where: { id: task } }, tags: {} },
        tags: {},
      });
      expect(data).toEqual({ tasks: [], tags: [] });
      const viaLink = await queryData(bob, {
        tasks: { $: { where: { tags: tag } } },
      });
      expect(viaLink.data.tasks).toEqual([]);
      const own = await queryData(bob, { tasks: {} });
      expect(own.data.tasks.map((item) => item.title)).toEqual(["Bob's task"]);
      await expectAliceUntouched(alice, task, tag);
    });

    it("can't update, merge or delete another person's records by id", async () => {
      const { alice, bob, task, tag } = await twoUsers();
      for (const action of ["update", "merge"] as const) {
        await expect(
          transactData(bob, {
            operations: [
              { action, entity: "tasks", id: task, data: { title: "pwned" } },
            ],
          }),
        ).rejects.toMatchObject({ status: 404 });
      }
      // Deleting an unknown id is a no-op.
      await transactData(bob, {
        operations: [
          { action: "delete", entity: "tasks", id: task },
          { action: "delete", entity: "tags", id: tag },
        ],
        confirm: true,
      });
      await expectAliceUntouched(alice, task, tag);
    });

    it("can't link to, unlink, or link from another person's records", async () => {
      const { alice, bob, task, tag, bobTask } = await twoUsers();
      await expect(
        transactData(bob, {
          operations: [
            {
              action: "link",
              entity: "tasks",
              id: bobTask,
              label: "tags",
              targetIds: tag,
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        transactData(bob, {
          operations: [
            {
              action: "link",
              entity: "tags",
              id: tag,
              label: "tasks",
              targetIds: bobTask,
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        transactData(bob, {
          operations: [
            {
              action: "unlink",
              entity: "tasks",
              id: task,
              label: "tags",
              targetIds: tag,
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 404 });
      const bobLinks = await sql()`
        select 1 from record_links where user_id = ${bob}`;
      expect(bobLinks).toHaveLength(0);
      await expectAliceUntouched(alice, task, tag);
    });

    it("can't take over another person's record id on create or upsert", async () => {
      const { alice, bob, task, tag } = await twoUsers();
      await expect(
        transactData(bob, {
          operations: [
            {
              action: "create",
              entity: "tasks",
              id: task,
              data: {
                title: "pwned",
                status: "todo",
                createdAt: NOW,
                updatedAt: NOW,
              },
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 409 });
      // The browser mutator path, which also offers upsert.
      await expect(
        zeroDb().transaction((tx) =>
          runTransact(tx, { userId: bob }, [
            {
              action: "upsert",
              entity: "tasks",
              id: task,
              data: {
                title: "pwned",
                status: "todo",
                createdAt: NOW,
                updatedAt: NOW,
              },
            },
          ]),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        zeroDb().transaction((tx) =>
          runTransact(tx, { userId: bob }, [
            {
              action: "update",
              entity: "tasks",
              id: task,
              data: { title: "pwned" },
            },
          ]),
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expectAliceUntouched(alice, task, tag);
    });

    it("checks unique fields per person", async () => {
      const { bob } = await twoUsers();
      // Alice already has a "private" tag; Bob may have his own.
      await expect(
        transactData(bob, {
          operations: [
            {
              action: "create",
              entity: "tags",
              data: { name: "private", createdAt: NOW },
            },
          ],
        }),
      ).resolves.toMatchObject({ committed: true });
    });
  });

  describe("schema plans", () => {
    it("adds a field without touching existing records", async () => {
      const userId = await signUp();
      const task = await createTask(userId);
      const added = await plan(userId, (schema) => {
        tasksEntity(schema).fields.push({
          name: "priority",
          type: "number",
          optional: true,
          indexed: true,
          unique: false,
        });
      });
      expect(added.steps).toEqual(["Add optional number field tasks.priority"]);
      expect(added.destructive).toBe(false);
      await applySchemaPlan(userId, added.id);

      const live = await getLiveSchema(userId);
      expect(tasksEntity(live).fields.map((field) => field.name)).toContain(
        "priority",
      );
      await transactData(userId, {
        operations: [
          {
            action: "update",
            entity: "tasks",
            id: task,
            data: { priority: 2 },
          },
        ],
      });
      const { data } = await queryData(userId, {
        tasks: {
          $: { where: { priority: { $gte: 2 } }, fields: ["priority"] },
        },
      });
      expect(data.tasks).toEqual([{ id: task, priority: 2 }]);

      // A plan is single-use.
      await expect(applySchemaPlan(userId, added.id)).rejects.toMatchObject({
        status: 409,
      });
    });

    it("moves values on rename and drops them on delete", async () => {
      const userId = await signUp();
      const task = await createTask(userId, { details: "Some details" });
      const other = await createTask(userId);

      const renamed = await plan(
        userId,
        (schema) => {
          const field = tasksEntity(schema).fields.find(
            (item) => item.name === "details",
          );
          if (field) field.name = "description";
        },
        [{ from: "tasks.details", to: "tasks.description" }],
      );
      expect(renamed.steps).toEqual([
        "Rename tasks.details to tasks.description",
      ]);
      await applySchemaPlan(userId, renamed.id);
      expect((await recordRow(task)).data).toMatchObject({
        description: "Some details",
      });
      expect((await recordRow(task)).data).not.toHaveProperty("details");
      expect((await recordRow(other)).data).not.toHaveProperty("description");

      const deleted = await plan(userId, (schema) => {
        const entity = tasksEntity(schema);
        entity.fields = entity.fields.filter(
          (field) => field.name !== "description",
        );
      });
      expect(deleted.destructive).toBe(true);
      expect(deleted.steps).toEqual([
        "Delete field tasks.description and its values",
      ]);
      await applySchemaPlan(userId, deleted.id);
      expect((await recordRow(task)).data).not.toHaveProperty("description");
      expect((await recordRow(task)).data).toMatchObject({ title: "Task" });
    });

    it("refuses to make a field required while records lack it", async () => {
      const userId = await signUp();
      const task = await createTask(userId, { dueAt: NOW });
      const missing = await createTask(userId);
      const makeRequired = (schema: SchemaSpec) => {
        const field = tasksEntity(schema).fields.find(
          (item) => item.name === "dueAt",
        );
        if (field) field.optional = false;
      };
      const refused = await plan(userId, makeRequired);
      expect(refused.steps).toEqual(["Make tasks.dueAt required"]);
      await expect(applySchemaPlan(userId, refused.id)).rejects.toMatchObject({
        status: 409,
        details: [
          "1 tasks record(s) have no dueAt, so it can't be required yet.",
        ],
      });
      const live = await getLiveSchema(userId);
      expect(
        tasksEntity(live).fields.find((field) => field.name === "dueAt")
          ?.optional,
      ).toBe(true);

      await transactData(userId, {
        operations: [
          {
            action: "update",
            entity: "tasks",
            id: missing,
            data: { dueAt: NOW },
          },
        ],
      });
      const accepted = await plan(userId, makeRequired);
      await applySchemaPlan(userId, accepted.id);
      // Now clearing it is refused at write time.
      await expect(
        transactData(userId, {
          operations: [
            {
              action: "update",
              entity: "tasks",
              id: task,
              data: { dueAt: null },
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("rejects a plan made against an older schema, or someone else's plan", async () => {
      const userId = await signUp();
      const stale = await plan(userId, (schema) => {
        tasksEntity(schema).fields.push({
          name: "a",
          type: "string",
          optional: true,
          indexed: false,
          unique: false,
        });
      });
      const fresh = await plan(userId, (schema) => {
        tasksEntity(schema).fields.push({
          name: "b",
          type: "string",
          optional: true,
          indexed: false,
          unique: false,
        });
      });
      const otherUser = await signUp();
      await expect(applySchemaPlan(otherUser, fresh.id)).rejects.toMatchObject({
        status: 404,
      });

      await applySchemaPlan(userId, fresh.id);
      await expect(applySchemaPlan(userId, stale.id)).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(/changed after this plan/),
      });
      const fields = tasksEntity(await getLiveSchema(userId)).fields.map(
        (field) => field.name,
      );
      expect(fields).toContain("b");
      expect(fields).not.toContain("a");
    });

    it("rejects invalid schemas and renames when planning", async () => {
      const userId = await signUp();
      await expect(
        createSchemaPlan(userId, { entities: [], links: [] }),
      ).rejects.toThrow();
      await expect(
        plan(userId, () => {}, [{ from: "tasks.nope", to: "tasks.title" }]),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe("views", () => {
    it("creates, lists, runs, updates and deletes saved views", async () => {
      const userId = await signUp();
      const todo = await createTask(userId, { title: "Todo" });
      const done = await createTask(userId, { title: "Done", status: "done" });

      const view = await createView(userId, {
        name: "Tasks by status",
        description: "Filter by status",
        query: {
          tasks: {
            $: {
              where: { status: { $param: "input.status" } },
              fields: ["title"],
            },
          },
        },
        parameters: { status: "todo" },
      });
      expect(view).toMatchObject({
        slug: "tasks-by-status",
        name: "Tasks by status",
        description: "Filter by status",
        parameters: { status: "todo" },
      });
      await expect(listViews(userId)).resolves.toEqual([view]);

      const byDefault = await runView(userId, "tasks-by-status");
      expect(byDefault.data.tasks).toEqual([{ id: todo, title: "Todo" }]);
      const overridden = await runView(userId, "tasks-by-status", {
        params: { status: "done" },
      });
      expect(overridden.data.tasks).toEqual([{ id: done, title: "Done" }]);
      await expect(
        runView(userId, "tasks-by-status", { params: { nope: 1 } }),
      ).rejects.toMatchObject({ status: 400 });

      // Same name again gets a fresh slug.
      const second = await createView(userId, {
        name: "Tasks by status",
        query: { tasks: {} },
      });
      expect(second.slug).toBe("tasks-by-status-2");
      await expect(
        createView(userId, {
          name: "Clash",
          slug: "tasks-by-status",
          query: { tasks: {} },
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        createView(userId, { name: "Bad", query: { missing: {} } }),
      ).rejects.toMatchObject({ status: 400 });

      const updated = await updateView(userId, "tasks-by-status-2", {
        name: "All tasks",
        slug: "all-tasks",
        description: null,
      });
      expect(updated).toMatchObject({ slug: "all-tasks", name: "All tasks" });
      expect(updated.description).toBeUndefined();
      await expect(getView(userId, "tasks-by-status-2")).rejects.toMatchObject({
        status: 404,
      });
      expect((await runView(userId, "all-tasks")).data.tasks).toHaveLength(2);

      // Another person sees none of it.
      const other = await signUp();
      await expect(listViews(other)).resolves.toEqual([]);
      await expect(runView(other, "all-tasks")).rejects.toMatchObject({
        status: 404,
      });
      await expect(deleteView(other, "all-tasks")).rejects.toMatchObject({
        status: 404,
      });

      await expect(deleteView(userId, "all-tasks")).resolves.toEqual({
        slug: "all-tasks",
        deleted: true,
      });
      expect((await listViews(userId)).map((item) => item.slug)).toEqual([
        "tasks-by-status",
      ]);
    });
  });
});
