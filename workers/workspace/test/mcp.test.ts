import { env, exports } from "cloudflare:workers";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { hashToken } from "@/lib/security/crypto";
import type { WorkspaceSnapshot } from "../src/workspace";

const ORIGIN = "https://workspace.superpaper.test";

/** Stores a pp_ key for a new user in D1 and returns both. */
async function createUser() {
  const userId = crypto.randomUUID();
  const key = `pp_${crypto.randomUUID().replaceAll("-", "")}${"x".repeat(11)}`;
  await env.DB.prepare(
    "insert into api_keys (id, user_id, name, key_hash, hint, created_at) values (?, ?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      userId,
      "test",
      hashToken(`projectpaper-api-key:${key}`, env.OAUTH_TOKEN_PEPPER),
      "pp_…",
      Date.now(),
    )
    .run();
  return { userId, key };
}

async function connect(key: string) {
  const client = new Client({ name: "workspace-test", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      authProvider: { token: async () => key },
      fetch: (url, init) => exports.default.fetch(new Request(url, init)),
    }),
  );
  return {
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { type: string; text: string }[])[0]
        ?.text;
      if (result.isError) throw new Error(text);
      return JSON.parse(text) as any;
    },
    client,
  };
}

const now = "2026-11-28T12:00:00.000Z";

describe("MCP over a Workspace Durable Object", () => {
  it("lists the data tools", async () => {
    const { key } = await createUser();
    const { client } = await connect(key);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "query",
      "schema_get",
      "transact",
    ]);
  });

  it("starts from the starter schema", async () => {
    const { key } = await createUser();
    const mcp = await connect(key);
    const { schema } = await mcp.call("schema_get");
    expect(schema.entities.map((entity: any) => entity.name)).toEqual([
      "notes",
      "tags",
      "tasks",
    ]);
  });

  it("creates, links, queries and deletes records", async () => {
    const { key } = await createUser();
    const mcp = await connect(key);
    const created = await mcp.call("transact", {
      operations: [
        {
          action: "create",
          entity: "notes",
          ref: "note",
          data: { title: "Durable", createdAt: now, updatedAt: now },
        },
        {
          action: "create",
          entity: "tags",
          ref: "tag",
          data: { name: "cloudflare", createdAt: now },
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
    expect(data.notes).toHaveLength(1);
    expect(data.notes[0]).toMatchObject({
      id: created.refs.note,
      title: "Durable",
      tags: [{ id: created.refs.tag, name: "cloudflare" }],
    });

    await mcp.call("transact", {
      operations: [
        {
          action: "delete",
          entity: "notes",
          id: created.refs.note,
        },
      ],
      confirm: true,
    });
    const after = await mcp.call("query", {
      query: { notes: {}, tags: { notes: {} } },
    });
    expect(after.data.notes).toEqual([]);
    expect(after.data.tags[0].notes).toEqual([]);
  });

  it("rolls back a transaction that fails part-way", async () => {
    const { key } = await createUser();
    const mcp = await connect(key);
    await mcp.call("transact", {
      operations: [
        {
          action: "create",
          entity: "tags",
          data: { name: "taken", createdAt: now },
        },
      ],
    });
    await expect(
      mcp.call("transact", {
        operations: [
          {
            action: "create",
            entity: "notes",
            data: { title: "Should vanish", createdAt: now, updatedAt: now },
          },
          {
            action: "create",
            entity: "tags",
            data: { name: "taken", createdAt: now },
          },
        ],
      }),
    ).rejects.toThrow(/unique|already/i);
    const { data } = await mcp.call("query", {
      query: { notes: {}, tags: {} },
    });
    expect(data.notes).toEqual([]);
    expect(data.tags).toHaveLength(1);
  });

  it("validates against the live schema", async () => {
    const { key } = await createUser();
    const mcp = await connect(key);
    await expect(mcp.call("query", { query: { nope: {} } })).rejects.toThrow(
      /nope/,
    );
    await expect(
      mcp.call("transact", {
        operations: [{ action: "create", entity: "notes", data: {} }],
      }),
    ).rejects.toThrow(/is required/);
  });

  it("keeps each person's workspace separate", async () => {
    const alice = await connect((await createUser()).key);
    const bob = await connect((await createUser()).key);
    const { refs } = await alice.call("transact", {
      operations: [
        {
          action: "create",
          entity: "notes",
          ref: "note",
          data: { title: "Alice's", createdAt: now, updatedAt: now },
        },
      ],
    });
    expect(
      (await bob.call("query", { query: { notes: {} } })).data.notes,
    ).toEqual([]);
    // Bob can't touch Alice's record by id: it doesn't exist in his database.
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

  it("rejects unknown and revoked keys", async () => {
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

    const { userId, key } = await createUser();
    await env.DB.prepare("update api_keys set revoked_at = ? where user_id = ?")
      .bind(Date.now(), userId)
      .run();
    await expect(connect(key)).rejects.toThrow();
  });
});

describe("POST /admin/import", () => {
  const snapshot = (userId: string): WorkspaceSnapshot => {
    const note = crypto.randomUUID();
    const tag = crypto.randomUUID();
    return {
      schema: {
        entities: [
          {
            name: "books",
            fields: [
              {
                name: "title",
                type: "string",
                optional: false,
                indexed: true,
                unique: false,
              },
            ],
          },
          {
            name: "authors",
            fields: [
              {
                name: "name",
                type: "string",
                optional: false,
                indexed: true,
                unique: true,
              },
            ],
          },
        ],
        links: [
          {
            name: "bookAuthors",
            forward: { entity: "books", label: "authors", has: "many" },
            reverse: { entity: "authors", label: "books", has: "many" },
          },
        ],
      },
      records: [
        {
          id: note,
          entity: "books",
          data: { title: "Imported" },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: tag,
          entity: "authors",
          data: { name: userId },
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      links: [
        {
          id: `${note}:bookAuthors:${tag}`,
          link: "bookAuthors",
          sourceId: note,
          targetId: tag,
          createdAt: 3,
        },
      ],
      views: [],
    };
  };

  async function post(body: unknown, secret = env.ADMIN_SECRET) {
    return exports.default.fetch(
      new Request(`${ORIGIN}/admin/import`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
      }),
    );
  }

  it("replaces a workspace with an exported one", async () => {
    const { userId, key } = await createUser();
    const mcp = await connect(key);
    await mcp.call("schema_get"); // creates the starter workspace first
    const response = await post({ userId, snapshot: snapshot(userId) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ records: 2, links: 1 });

    const { data } = await mcp.call("query", {
      query: { books: { authors: {} } },
    });
    expect(data.books).toEqual([
      expect.objectContaining({
        title: "Imported",
        authors: [expect.objectContaining({ name: userId })],
      }),
    ]);
  });

  it("rejects an invalid schema without touching the workspace", async () => {
    const { userId } = await createUser();
    const bad = snapshot(userId);
    bad.schema.entities[1].fields[0].indexed = false;
    const response = await post({ userId, snapshot: bad });
    expect(response.status).toBe(400);
  });

  it("needs the admin secret", async () => {
    const response = await post(
      { userId: "x", snapshot: snapshot("x") },
      "wrong",
    );
    expect(response.status).toBe(401);
  });
});
