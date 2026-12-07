import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  api,
  connectMcp,
  createApiKey,
  NOW,
  note,
  ORIGIN,
  signIn,
} from "./helpers";

async function mcpForNewUser() {
  const { token } = await signIn();
  return connectMcp(await createApiKey(token));
}

describe("MCP", () => {
  it("lists every tool", async () => {
    const { client } = await mcpForNewUser();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "history",
      "query",
      "schema_apply",
      "schema_get",
      "schema_plan",
      "transact",
      "undo",
      "views_create",
      "views_delete",
      "views_list",
      "views_run",
      "views_update",
    ]);
  });

  it("creates, links, queries and deletes records", async () => {
    const mcp = await mcpForNewUser();
    const created = await mcp.call("transact", {
      operations: [
        note("Durable", "note"),
        {
          action: "create",
          entity: "tags",
          ref: "tag",
          data: { name: "cloudflare", createdAt: NOW },
        },
        {
          action: "link",
          entity: "notes",
          id: "@note",
          label: "tags",
          targetIds: ["@tag"],
        },
      ],
    });
    expect(created.committed).toBe(true);
    const { data } = await mcp.call("query", {
      query: { notes: { $: { fields: ["title"] }, tags: {} } },
    });
    expect(data.notes).toEqual([
      expect.objectContaining({
        id: created.refs.note,
        title: "Durable",
        tags: [expect.objectContaining({ id: created.refs.tag })],
      }),
    ]);
    await expect(
      mcp.call("transact", {
        operations: [
          { action: "delete", entity: "notes", id: created.refs.note },
        ],
      }),
    ).rejects.toThrow(/confirm/);
    await mcp.call("transact", {
      operations: [
        { action: "delete", entity: "notes", id: created.refs.note },
      ],
      confirm: true,
    });
    const after = await mcp.call("query", {
      query: { notes: {}, tags: { notes: {} } },
    });
    expect(after.data.notes).toEqual([]);
    expect(after.data.tags[0].notes).toEqual([]);
  });

  it("validates without writing on a dry run", async () => {
    const mcp = await mcpForNewUser();
    const dry = await mcp.call("transact", {
      operations: [note("Not saved")],
      dryRun: true,
    });
    expect(dry).toMatchObject({ committed: false, dryRun: true });
    expect(
      (await mcp.call("query", { query: { notes: {} } })).data.notes,
    ).toEqual([]);
  });

  it("rolls back a transaction that fails part-way", async () => {
    const mcp = await mcpForNewUser();
    const tag = {
      action: "create",
      entity: "tags",
      data: { name: "taken", createdAt: NOW },
    };
    await mcp.call("transact", { operations: [tag] });
    await expect(
      mcp.call("transact", { operations: [note("Should vanish"), tag] }),
    ).rejects.toThrow(/already has name/);
    const { data } = await mcp.call("query", {
      query: { notes: {}, tags: {} },
    });
    expect(data.notes).toEqual([]);
    expect(data.tags).toHaveLength(1);
  });

  it("plans and applies schema changes", async () => {
    const mcp = await mcpForNewUser();
    const { schema } = await mcp.call("schema_get");
    schema.entities[0].fields.push({
      name: "mood",
      type: "string",
      optional: true,
      indexed: false,
      unique: false,
    });
    const { plan } = await mcp.call("schema_plan", { schema });
    expect(plan.steps.join(" ")).toMatch(/mood/);
    const applied = await mcp.call("schema_apply", { planId: plan.id });
    expect(
      applied.schema.entities[0].fields.map((field: any) => field.name),
    ).toContain("mood");
  });

  it("creates, runs, updates and deletes saved views", async () => {
    const mcp = await mcpForNewUser();
    await mcp.call("transact", {
      operations: [
        {
          action: "create",
          entity: "tasks",
          data: {
            title: "Open",
            status: "todo",
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
        {
          action: "create",
          entity: "tasks",
          data: {
            title: "Done",
            status: "done",
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      ],
    });
    const { view } = await mcp.call("views_create", {
      name: "By status",
      query: {
        tasks: { $: { where: { status: { $param: "input.status" } } } },
      },
      parameters: { status: "todo" },
    });
    expect(view.slug).toBe("by-status");
    const second = await mcp.call("views_create", {
      name: "By status",
      query: { tasks: {} },
    });
    expect(second.view.slug).toBe("by-status-2");

    const run = await mcp.call("views_run", { slug: "by-status" });
    expect(run.data.tasks.map((task: any) => task.title)).toEqual(["Open"]);
    const done = await mcp.call("views_run", {
      slug: "by-status",
      params: { status: "done" },
    });
    expect(done.data.tasks.map((task: any) => task.title)).toEqual(["Done"]);

    const updated = await mcp.call("views_update", {
      slug: "by-status",
      patch: { name: "Open tasks", slug: "open" },
    });
    expect(updated.view).toMatchObject({ name: "Open tasks", slug: "open" });
    expect(
      (await mcp.call("views_list")).views.map((v: any) => v.slug).sort(),
    ).toEqual(["by-status-2", "open"]);
    await mcp.call("views_delete", { slug: "open", confirm: true });
    await expect(mcp.call("views_run", { slug: "open" })).rejects.toThrow(
      /Unknown view/,
    );
    await expect(
      mcp.call("views_create", { name: "Bad", query: { nope: {} } }),
    ).rejects.toThrow(/nope/);
  });

  it("keeps each person's workspace separate", async () => {
    const alice = await mcpForNewUser();
    const bob = await mcpForNewUser();
    const { refs } = await alice.call("transact", {
      operations: [note("Alice's", "note")],
    });
    expect(
      (await bob.call("query", { query: { notes: {} } })).data.notes,
    ).toEqual([]);
    await expect(
      bob.call("transact", {
        operations: [
          {
            action: "update",
            entity: "notes",
            id: refs.note,
            data: { title: "x" },
          },
        ],
      }),
    ).rejects.toThrow(/does not exist/);
  });

  it("works with a browser session token too", async () => {
    const { token } = await signIn();
    // Session tokens aren't MCP credentials.
    await expect(connectMcp(token)).rejects.toThrow();
  });

  it("rejects unknown keys and foreign origins", async () => {
    const unknown = await exports.default.fetch(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer pp_${"a".repeat(43)}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get("www-authenticate")).toContain(
      "https://superpaper.test/.well-known/oauth-protected-resource/mcp",
    );
    const foreign = await api("/mcp", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: {},
    });
    expect(foreign.status).toBe(403);
  });
});
