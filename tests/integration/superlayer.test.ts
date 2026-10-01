import { id, init } from "@superlayer/admin";
import { i, PlatformApi } from "@superlayer/platform";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schemaSpecToSuperlayer } from "../../lib/schema/compiler";
import { STARTER_SCHEMA } from "../../lib/schema/starter";
import {
  queryDataWithDb,
  transactDataWithDb,
} from "../../lib/server/data-service";
import { DATA_APP_PERMISSIONS } from "../../lib/superlayer/data-permissions";

const platformToken = process.env.SUPERLAYER_PLATFORM_TOKEN;

// Superlayer has no temporary apps, so the suite provisions real data apps the
// same way production does and deletes them afterwards.
describe.skipIf(!platformToken)("disposable Superlayer data apps", () => {
  const platform = new PlatformApi({ auth: { token: platformToken ?? "" } });
  let first: Awaited<ReturnType<typeof platform.createApp>>["app"];
  let second: Awaited<ReturnType<typeof platform.createApp>>["app"];

  beforeAll(async () => {
    [first, second] = await Promise.all(
      ["one", "two"].map(
        async (suffix) =>
          (
            await platform.createApp({
              title: `projectpaper-integration-${suffix}`,
              schema: schemaSpecToSuperlayer(STARTER_SCHEMA),
              perms: DATA_APP_PERMISSIONS,
            })
          ).app,
      ),
    );
  });

  afterAll(async () => {
    await Promise.all(
      [first, second]
        .filter((app) => app !== undefined)
        .map((app) => platform.deleteApp(app.id)),
    );
  });

  it("keeps records isolated and supports full admin CRUD", async () => {
    const firstDb = init({ appId: first.id, adminToken: first.adminToken });
    const secondDb = init({ appId: second.id, adminToken: second.adminToken });
    const noteId = id();
    const now = new Date().toISOString();
    await firstDb.transact(
      firstDb.tx.notes[noteId].update({
        title: "Private note",
        createdAt: now,
        updatedAt: now,
      }),
    );
    expect((await firstDb.query({ notes: {} })).notes).toHaveLength(1);
    expect((await secondDb.query({ notes: {} })).notes).toHaveLength(0);
    await firstDb.transact(
      firstDb.tx.notes[noteId].update({ title: "Updated note" }),
    );
    expect((await firstDb.query({ notes: {} })).notes[0].title).toBe(
      "Updated note",
    );
    await firstDb.transact(firstDb.tx.notes[noteId].delete());
    expect((await firstDb.query({ notes: {} })).notes).toHaveLength(0);
  });

  it("creates a query-based saved view without the legacy entity field", async () => {
    const db = init({ appId: second.id, adminToken: second.adminToken });
    const viewId = id();
    const now = new Date().toISOString();
    await db.transact(
      db.tx._views[viewId].update({
        name: "Open tasks",
        slug: `open-tasks-${Date.now()}`,
        query: { tasks: { $: { where: { status: "todo" } } } },
        createdAt: now,
        updatedAt: now,
      }),
    );
    const stored = await db.query({ _views: { $: { where: { id: viewId } } } });
    expect(stored._views).toHaveLength(1);
    await db.transact(db.tx._views[viewId].delete());
  });

  it("runs the generic query and atomic transaction contracts end to end", async () => {
    const db = init({
      appId: first.id,
      adminToken: first.adminToken,
      useDateObjects: true,
    });
    const now = new Date().toISOString();
    const written = await transactDataWithDb(STARTER_SCHEMA, db, {
      operations: [
        {
          action: "create",
          entity: "notes",
          ref: "note",
          data: { title: "Generic contract", createdAt: now, updatedAt: now },
        },
        {
          action: "create",
          entity: "tags",
          ref: "tag",
          data: { name: `contract-${Date.now()}`, createdAt: now },
        },
        {
          action: "link",
          entity: "notes",
          id: "@note",
          label: "tags",
          targetIds: "@tag",
        },
      ],
    });

    expect(written.committed).toBe(true);
    const queried = await queryDataWithDb(STARTER_SCHEMA, db, {
      notes: {
        $: {
          where: { id: written.refs.note },
          fields: ["title"],
          limit: 1,
        },
        tags: { $: { fields: ["name"] } },
      },
    });
    const notes = queried.data.notes as {
      id: string;
      title: string;
      tags: unknown[];
    }[];
    expect(notes).toMatchObject([
      { id: written.refs.note, title: "Generic contract" },
    ]);
    expect(notes[0].tags).toHaveLength(1);

    await transactDataWithDb(STARTER_SCHEMA, db, {
      operations: [
        {
          action: "update",
          entity: "notes",
          id: written.refs.note,
          data: { body: "updated atomically" },
        },
        {
          action: "unlink",
          entity: "notes",
          id: written.refs.note,
          label: "tags",
          targetIds: written.refs.tag,
        },
      ],
    });
    const updated = await queryDataWithDb(STARTER_SCHEMA, db, {
      notes: {
        $: { where: { id: written.refs.note }, limit: 1 },
        tags: {},
      },
    });
    const updatedNotes = updated.data.notes as {
      body: string;
      tags: unknown[];
    }[];
    expect(updatedNotes[0].body).toBe("updated atomically");
    expect(updatedNotes[0].tags).toHaveLength(0);

    await transactDataWithDb(STARTER_SCHEMA, db, {
      operations: [
        { action: "delete", entity: "notes", id: written.refs.note },
        { action: "delete", entity: "tags", id: written.refs.tag },
      ],
      confirm: true,
    });
  });

  it("plans and pushes an additive schema change with an app-scoped admin token", async () => {
    const scopedPlatform = new PlatformApi({
      auth: { token: first.adminToken },
    });
    const proposed = i.schema({
      entities: {
        ...schemaSpecToSuperlayer(STARTER_SCHEMA).entities,
        bookmarks: i.entity({
          url: i.string().unique().indexed(),
          title: i.string().optional(),
        }),
      },
      links: schemaSpecToSuperlayer(STARTER_SCHEMA).links,
    });
    const plan = await scopedPlatform.planSchemaPush(first.id, {
      schema: proposed,
      overwrite: true,
    });
    expect(
      plan.steps.some((step) => step.friendlyDescription.includes("bookmarks")),
    ).toBe(true);
    const pushed = await scopedPlatform.schemaPush(first.id, {
      schema: proposed,
      overwrite: true,
    });
    expect(pushed.summary.errorCount).toBe(0);
  });
});
