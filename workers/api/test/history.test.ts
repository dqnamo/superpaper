import { describe, expect, it } from "vitest";
import { api, connectMcp, createApiKey, NOW, note, signIn } from "./helpers";
import { merge, TestSocket } from "./sockets";

async function setup() {
  const { token } = await signIn();
  const mcp = await connectMcp(await createApiKey(token, "Claude"));
  return { token, mcp };
}

const tag = (name: string, ref?: string) => ({
  action: "create",
  entity: "tags",
  ...(ref ? { ref } : {}),
  data: { name, createdAt: NOW },
});

async function titles(mcp: Awaited<ReturnType<typeof setup>>["mcp"]) {
  const { data } = await mcp.call("query", {
    query: {
      notes: { $: { fields: ["title"] }, tags: { $: { fields: ["name"] } } },
    },
  });
  return (data.notes as { title: string; tags: { name: string }[] }[])
    .map((n) => `${n.title}[${n.tags.map((t) => t.name).join(",")}]`)
    .sort();
}

describe("change history", () => {
  it("records each write as one change, with who made it", async () => {
    const { token, mcp } = await setup();
    const created = await mcp.call("transact", {
      operations: [
        note("First", "n"),
        tag("work", "t"),
        {
          action: "link",
          entity: "notes",
          id: "@n",
          label: "tags",
          targetIds: ["@t"],
        },
      ],
    });
    expect(created.change).toEqual(expect.any(Number));

    await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: { title: "From the app", createdAt: NOW, updatedAt: NOW } },
    });

    const history = await mcp.call("history", {});
    expect(history.you).toMatch(/^api-key:/);
    expect(history.changes).toHaveLength(2);
    const [byApp, byAgent] = history.changes;
    expect(byApp.by).toEqual({ type: "user", actorId: "user" });
    expect(byApp.counts.created).toBe(1);
    expect(byAgent.change).toBe(created.change);
    expect(byAgent.by).toMatchObject({
      type: "api_key",
      name: "Claude",
      actorId: history.you,
    });
    expect(byAgent.via).toBe("mcp");
    expect(byAgent.counts).toMatchObject({ created: 2, linked: 1 });
    expect(byAgent.entities).toEqual(["notes", "tags"]);

    const mine = await mcp.call("history", {
      actor: history.you,
      details: true,
    });
    expect(mine.changes).toHaveLength(1);
    expect(mine.changes[0].rows.map((r: { op: string }) => r.op)).toEqual([
      "created",
      "created",
      "created",
    ]);
  });

  it("undoes a delete, bringing back cascaded links", async () => {
    const { mcp } = await setup();
    const { refs } = await mcp.call("transact", {
      operations: [
        note("Keep me", "n"),
        tag("home", "t"),
        {
          action: "link",
          entity: "notes",
          id: "@n",
          label: "tags",
          targetIds: ["@t"],
        },
      ],
    });
    const deleted = await mcp.call("transact", {
      confirm: true,
      operations: [{ action: "delete", entity: "notes", id: refs.n }],
    });
    expect(await titles(mcp)).toEqual([]);

    const trash = await mcp.call("history", { deleted: true });
    expect(trash.changes.map((c: { change: number }) => c.change)).toEqual([
      deleted.change,
    ]);

    const preview = await mcp.call("undo", {
      changes: [deleted.change],
      dryRun: true,
    });
    expect(preview).toMatchObject({
      committed: false,
      change: null,
      restored: { records: 1, links: 1 },
    });
    expect(await titles(mcp)).toEqual([]);

    await expect(
      mcp.call("undo", { changes: [deleted.change] }),
    ).rejects.toThrow(/confirm/);
    const undone = await mcp.call("undo", {
      changes: [deleted.change],
      confirm: true,
    });
    expect(undone).toMatchObject({
      committed: true,
      restored: { records: 1, links: 1 },
    });
    expect(await titles(mcp)).toEqual(["Keep me[home]"]);

    // Undone changes can't be undone twice, but the undo can be undone.
    await expect(
      mcp.call("undo", { changes: [deleted.change], confirm: true }),
    ).rejects.toThrow(/already undone/);
    await mcp.call("undo", { changes: [undone.change], confirm: true });
    expect(await titles(mcp)).toEqual([]);
    const after = await mcp.call("history", { change: deleted.change });
    expect(after.changes[0].undoneBy).toBeNull();
  });

  it("reverts edits and removes created records", async () => {
    const { mcp } = await setup();
    const { refs } = await mcp.call("transact", {
      operations: [note("Draft", "n")],
    });
    const edit = await mcp.call("transact", {
      operations: [
        {
          action: "update",
          entity: "notes",
          id: refs.n,
          data: { title: "Oops" },
        },
      ],
    });
    await mcp.call("undo", { changes: [edit.change], confirm: true });
    expect(await titles(mcp)).toEqual(["Draft[]"]);

    const more = await mcp.call("transact", { operations: [note("Extra")] });
    await mcp.call("undo", { changes: [more.change], confirm: true });
    expect(await titles(mcp)).toEqual(["Draft[]"]);
  });

  it("refuses to overwrite later edits unless forced", async () => {
    const { mcp } = await setup();
    const { refs, change } = await mcp.call("transact", {
      operations: [note("One", "n")],
    });
    const first = await mcp.call("transact", {
      operations: [
        {
          action: "update",
          entity: "notes",
          id: refs.n,
          data: { title: "Two" },
        },
      ],
    });
    await mcp.call("transact", {
      operations: [
        {
          action: "update",
          entity: "notes",
          id: refs.n,
          data: { title: "Three" },
        },
      ],
    });
    await expect(
      mcp.call("undo", { changes: [first.change], confirm: true }),
    ).rejects.toThrow(/changed since/);
    expect(await titles(mcp)).toEqual(["Three[]"]);

    const forced = await mcp.call("undo", {
      changes: [first.change],
      confirm: true,
      force: true,
    });
    expect(forced.overwritten).toEqual([
      { change: first.change, kind: "record", id: refs.n, name: "notes" },
    ]);
    expect(await titles(mcp)).toEqual(["One[]"]);
    expect(change).toBeLessThan(first.change);
  });

  it("undoes several changes at once, newest first", async () => {
    const { mcp } = await setup();
    const { refs } = await mcp.call("transact", {
      operations: [note("Start", "n")],
    });
    const a = await mcp.call("transact", {
      operations: [
        { action: "update", entity: "notes", id: refs.n, data: { title: "A" } },
      ],
    });
    const b = await mcp.call("transact", {
      operations: [
        { action: "update", entity: "notes", id: refs.n, data: { title: "B" } },
      ],
    });
    await mcp.call("undo", { changes: [a.change, b.change], confirm: true });
    expect(await titles(mcp)).toEqual(["Start[]"]);
  });

  it("refuses a restore that breaks a unique field", async () => {
    const { mcp } = await setup();
    const { refs } = await mcp.call("transact", {
      operations: [tag("dup", "t")],
    });
    const deleted = await mcp.call("transact", {
      confirm: true,
      operations: [{ action: "delete", entity: "tags", id: refs.t }],
    });
    await mcp.call("transact", { operations: [tag("dup")] });
    await expect(
      mcp.call("undo", { changes: [deleted.change], confirm: true }),
    ).rejects.toThrow(/already has name/);
  });

  it("skips links to records that are gone", async () => {
    const { mcp } = await setup();
    const { refs } = await mcp.call("transact", {
      operations: [
        note("Linked", "n"),
        tag("gone", "t"),
        {
          action: "link",
          entity: "notes",
          id: "@n",
          label: "tags",
          targetIds: ["@t"],
        },
      ],
    });
    const deleted = await mcp.call("transact", {
      confirm: true,
      operations: [{ action: "delete", entity: "notes", id: refs.n }],
    });
    await mcp.call("transact", {
      confirm: true,
      operations: [{ action: "delete", entity: "tags", id: refs.t }],
    });
    const undone = await mcp.call("undo", {
      changes: [deleted.change],
      confirm: true,
    });
    expect(undone.restored).toMatchObject({ records: 1, links: 0 });
    expect(undone.skipped).toHaveLength(1);
    expect(await titles(mcp)).toEqual(["Linked[]"]);
  });

  it("restores deleted views", async () => {
    const { mcp } = await setup();
    await mcp.call("views_create", {
      slug: "all-notes",
      name: "All notes",
      query: { notes: {} },
    });
    await mcp.call("views_delete", { slug: "all-notes", confirm: true });
    const [deletion] = (await mcp.call("history", { limit: 1 })).changes;
    expect(deletion.counts.views).toBe(1);
    await mcp.call("undo", { changes: [deletion.change], confirm: true });
    const { views } = await mcp.call("views_list");
    expect(views.map((v: { slug: string }) => v.slug)).toEqual(["all-notes"]);
  });

  it("records the app's sync writes and undoes a deletion by record", async () => {
    const { token } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello(0, ["tab"]);
    const id = crypto.randomUUID();
    const push = (mutationId: number, operations: unknown[]) =>
      socket.send({
        t: "push",
        mutations: [
          {
            clientId: "tab",
            id: mutationId,
            name: "data.transact",
            args: { operations },
          },
        ],
      });
    push(1, [
      {
        action: "upsert",
        entity: "notes",
        id,
        data: { title: "Synced", createdAt: NOW, updatedAt: NOW },
      },
    ]);
    await socket.sync();
    push(2, [{ action: "delete", entity: "notes", id }]);
    const gone = merge(await socket.sync());
    expect(gone.deleted?.records).toEqual([id]);

    const { body: page } = await api("/api/history?deleted=true", { token });
    expect(page.changes).toHaveLength(1);
    expect(page.changes[0]).toMatchObject({ by: { type: "user" }, via: "app" });

    const { status, body } = await api("/api/history/undo", {
      method: "POST",
      token,
      body: { record: id },
    });
    expect(status).toBe(200);
    expect(body.restored.records).toBe(1);
    const back = merge(await socket.sync());
    expect(back.records.map((r) => r.id)).toEqual([id]);
    socket.close();
  });

  it("does not file writes that changed nothing", async () => {
    const { mcp } = await setup();
    await mcp.call("transact", {
      confirm: true,
      operations: [
        { action: "delete", entity: "notes", id: crypto.randomUUID() },
      ],
    });
    expect((await mcp.call("history", {})).changes).toEqual([]);
  });
});
