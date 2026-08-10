import { id, init } from "@instantdb/admin";
import { i, PlatformApi } from "@instantdb/platform";
import { beforeAll, describe, expect, it } from "vitest";
import { DATA_APP_PERMISSIONS } from "../../lib/instant/data-permissions";
import { schemaSpecToInstant } from "../../lib/schema/compiler";
import { STARTER_SCHEMA } from "../../lib/schema/starter";

describe("disposable Instant data apps", () => {
  const platform = new PlatformApi();
  let first: Awaited<ReturnType<typeof platform.createTemporaryApp>>["app"];
  let second: Awaited<ReturnType<typeof platform.createTemporaryApp>>["app"];

  beforeAll(async () => {
    [first, second] = await Promise.all(
      ["one", "two"].map(
        async (suffix) =>
          (
            await platform.createTemporaryApp({
              title: `projectpaper-integration-${suffix}`,
              schema: schemaSpecToInstant(STARTER_SCHEMA),
              rules: { code: DATA_APP_PERMISSIONS },
            })
          ).app,
      ),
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

  it("plans and pushes an additive schema change with an app-scoped admin token", async () => {
    const scopedPlatform = new PlatformApi({
      auth: { token: first.adminToken },
    });
    const proposed = i.schema({
      entities: {
        ...schemaSpecToInstant(STARTER_SCHEMA).entities,
        bookmarks: i.entity({
          url: i.string().unique().indexed(),
          title: i.string().optional(),
        }),
      },
      links: schemaSpecToInstant(STARTER_SCHEMA).links,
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
