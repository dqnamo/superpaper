import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  type ClientMessage,
  type ServerMessage,
  SYNC_PROTOCOL,
} from "@/lib/sync/protocol";
import {
  api,
  connectMcp,
  createApiKey,
  NOW,
  note,
  ORIGIN,
  signIn,
} from "./helpers";

type SyncMessage = Extract<ServerMessage, { t: "sync" }>;

/** A sync socket with a queue of what the server sent. */
class TestSocket {
  private queue: ServerMessage[] = [];
  private waiters: (() => void)[] = [];

  constructor(public socket: WebSocket) {
    socket.accept();
    socket.addEventListener("message", (event) => {
      this.queue.push(JSON.parse(event.data as string));
      for (const wake of this.waiters.splice(0)) wake();
    });
  }

  static async open(token: string) {
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/sync`, {
        headers: {
          upgrade: "websocket",
          "sec-websocket-protocol": `${SYNC_PROTOCOL}, ${token}`,
        },
      }),
    );
    if (!response.webSocket) {
      throw new Error(`No socket (${response.status})`);
    }
    expect(response.headers.get("sec-websocket-protocol")).toBe(SYNC_PROTOCOL);
    return new TestSocket(response.webSocket);
  }

  send(message: ClientMessage) {
    this.socket.send(JSON.stringify(message));
  }

  /** The next message matching `match`, waiting up to two seconds. */
  async next<T extends ServerMessage>(
    match: (message: ServerMessage) => boolean = () => true,
  ): Promise<T> {
    const deadline = Date.now() + 2000;
    for (;;) {
      const index = this.queue.findIndex(match);
      if (index >= 0) return this.queue.splice(index, 1)[0] as T;
      if (Date.now() > deadline) {
        throw new Error(`Timed out; queue: ${JSON.stringify(this.queue)}`);
      }
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  /** Reads a whole sync (all its parts). */
  async sync(): Promise<SyncMessage[]> {
    const parts: SyncMessage[] = [];
    for (;;) {
      const part = await this.next<SyncMessage>((m) => m.t === "sync");
      parts.push(part);
      if (!part.partial) return parts;
    }
  }

  async hello(version = 0, clientIds = ["tab-1"]) {
    this.send({ t: "hello", version, clientIds });
    const parts = await this.sync();
    return merge(parts);
  }

  close() {
    this.socket.close();
  }
}

function merge(parts: SyncMessage[]) {
  const last = parts[parts.length - 1];
  return {
    ...last,
    schema: parts.find((part) => part.schema)?.schema,
    records: parts.flatMap((part) => part.records ?? []),
    links: parts.flatMap((part) => part.links ?? []),
    views: parts.flatMap((part) => part.views ?? []),
    deleted: parts.find((part) => part.deleted)?.deleted,
    reset: parts[0].reset,
  };
}

const transact = (clientId: string, id: number, operations: unknown[]) => ({
  t: "push" as const,
  mutations: [
    { clientId, id, name: "data.transact" as const, args: { operations } },
  ],
});

function upsertNote(id: string, title: string) {
  return {
    action: "upsert",
    entity: "notes",
    id,
    data: { title, createdAt: NOW, updatedAt: NOW },
  };
}

describe("sync", () => {
  it("refuses sockets without a valid session", async () => {
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/sync`, {
        headers: {
          upgrade: "websocket",
          "sec-websocket-protocol": `${SYNC_PROTOCOL}, sps_nope`,
        },
      }),
    );
    expect(response.status).toBe(401);
  });

  it("sends a full snapshot to a new browser", async () => {
    const { token } = await signIn();
    await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: { title: "Existing", createdAt: NOW, updatedAt: NOW } },
    });
    const socket = await TestSocket.open(token);
    const first = await socket.hello();
    expect(first.reset).toBe(true);
    expect(first.version).toBeGreaterThan(0);
    expect(first.schema?.spec.entities.map((e) => e.name)).toEqual([
      "notes",
      "tags",
      "tasks",
    ]);
    expect(first.records.map((r) => r.data.title)).toEqual(["Existing"]);
    expect(first.lmids).toEqual({ "tab-1": 0 });
    socket.close();
  });

  it("applies pushed mutations, acknowledges them, and tells other tabs", async () => {
    const { token } = await signIn();
    const tabA = await TestSocket.open(token);
    const tabB = await TestSocket.open(token);
    const start = await tabA.hello(0, ["a"]);
    await tabB.hello(0, ["b"]);

    const id = crypto.randomUUID();
    tabA.send(transact("a", 1, [upsertNote(id, "From A")]));
    const ack = merge(await tabA.sync());
    expect(ack.reset).toBeUndefined();
    expect(ack.version).toBeGreaterThan(start.version);
    expect(ack.lmids).toEqual({ a: 1 });
    expect(ack.records.map((r) => r.id)).toEqual([id]);

    const seen = merge(await tabB.sync());
    expect(seen.records.map((r) => r.data.title)).toEqual(["From A"]);
    expect(seen.lmids).toEqual({ b: 0 });

    // A resent mutation is applied once.
    tabA.send(transact("a", 1, [upsertNote(crypto.randomUUID(), "Dup")]));
    tabA.send({ t: "ping" });
    await tabA.next((m) => m.t === "pong");
    const notes = await api("/api/entities/notes", { token });
    expect(notes.body.records).toHaveLength(1);
    tabA.close();
    tabB.close();
  });

  it("rejects a bad mutation, reports it, and moves on", async () => {
    const { token } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello(0, ["c"]);
    socket.send({
      t: "push",
      mutations: [
        {
          clientId: "c",
          id: 1,
          name: "data.transact",
          args: {
            operations: [{ action: "create", entity: "notes", data: {} }],
          },
        },
        {
          clientId: "c",
          id: 2,
          name: "data.transact",
          args: { operations: [upsertNote(crypto.randomUUID(), "Fine")] },
        },
      ],
    });
    const rejected = await socket.next<
      Extract<ServerMessage, { t: "rejected" }>
    >((m) => m.t === "rejected");
    expect(rejected).toMatchObject({
      clientId: "c",
      mutationId: 1,
      status: 400,
    });
    expect(rejected.message).toMatch(/required/);
    const after = merge(await socket.sync());
    expect(after.lmids).toEqual({ c: 2 });
    expect(after.records.map((r) => r.data.title)).toEqual(["Fine"]);
    socket.close();
  });

  it("catches a returning browser up with only what changed, including deletions", async () => {
    const { token } = await signIn();
    const first = await TestSocket.open(token);
    const keep = crypto.randomUUID();
    const drop = crypto.randomUUID();
    const tag = crypto.randomUUID();
    await first.hello(0, ["d"]);
    first.send(
      transact("d", 1, [
        upsertNote(keep, "Keep"),
        upsertNote(drop, "Drop"),
        {
          action: "upsert",
          entity: "tags",
          id: tag,
          data: { name: "t", createdAt: NOW },
        },
        {
          action: "link",
          entity: "notes",
          id: drop,
          label: "tags",
          targetIds: [tag],
        },
      ]),
    );
    const synced = merge(await first.sync());
    expect(synced.links).toHaveLength(1);
    first.close();

    // While it's away: one delete (taking its link with it) and one edit.
    const mcp = await connectMcp(await createApiKey(token));
    await mcp.call("transact", {
      operations: [
        { action: "delete", entity: "notes", id: drop },
        {
          action: "update",
          entity: "notes",
          id: keep,
          data: { title: "Kept" },
        },
      ],
      confirm: true,
    });

    const again = await TestSocket.open(token);
    const delta = await again.hello(synced.version, ["d"]);
    expect(delta.reset).toBeUndefined();
    expect(delta.records.map((r) => r.data.title)).toEqual(["Kept"]);
    expect(delta.deleted?.records).toEqual([drop]);
    expect(delta.deleted?.links).toEqual([synced.links[0].id]);
    expect(delta.schema).toBeUndefined();
    expect(delta.lmids).toEqual({ d: 1 });
    again.close();
  });

  it("pushes API and MCP writes to open browsers live", async () => {
    const { token } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello();
    const mcp = await connectMcp(await createApiKey(token));
    await mcp.call("transact", { operations: [note("Over MCP")] });
    const live = merge(await socket.sync());
    expect(live.records.map((r) => r.data.title)).toEqual(["Over MCP"]);

    await mcp.call("views_create", { name: "All notes", query: { notes: {} } });
    const view = merge(await socket.sync());
    expect(view.views.map((v) => v.slug)).toEqual(["all-notes"]);

    const { schema } = await mcp.call("schema_get");
    schema.entities[0].fields.push({
      name: "extra",
      type: "string",
      optional: true,
      indexed: false,
      unique: false,
    });
    const { plan } = await mcp.call("schema_plan", { schema });
    await mcp.call("schema_apply", { planId: plan.id });
    const changed = merge(await socket.sync());
    expect(
      changed.schema?.spec.entities[0].fields.map((f) => f.name),
    ).toContain("extra");
    socket.close();
  });

  it("syncs saved views written by the browser", async () => {
    const { token } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello(0, ["v"]);
    const viewId = crypto.randomUUID();
    socket.send({
      t: "push",
      mutations: [
        {
          clientId: "v",
          id: 1,
          name: "views.save",
          args: {
            id: viewId,
            slug: "mine",
            name: "Mine",
            query: { notes: {} },
          },
        },
      ],
    });
    const saved = merge(await socket.sync());
    expect(saved.views).toEqual([
      expect.objectContaining({ id: viewId, slug: "mine", description: null }),
    ]);
    socket.send({
      t: "push",
      mutations: [
        { clientId: "v", id: 2, name: "views.delete", args: { id: viewId } },
      ],
    });
    const removed = merge(await socket.sync());
    expect(removed.deleted?.views).toEqual([viewId]);
    socket.close();
  });

  it("splits a large snapshot into parts", async () => {
    const { token } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello(0, ["big"]);
    const operations = Array.from({ length: 500 }, (_, index) =>
      upsertNote(crypto.randomUUID(), `Note ${index}`),
    );
    for (let id = 1; id <= 5; id += 1) {
      socket.send(
        transact(
          "big",
          id,
          operations.map((op) => ({ ...op, id: crypto.randomUUID() })),
        ),
      );
      await socket.sync();
    }
    const fresh = await TestSocket.open(token);
    fresh.send({ t: "hello", version: 0, clientIds: [] });
    const parts = await fresh.sync();
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.slice(0, -1).every((part) => part.partial)).toBe(true);
    expect(merge(parts).records).toHaveLength(2500);
    socket.close();
    fresh.close();
  });

  it("closes open browsers when the account is deleted", async () => {
    const { token, email } = await signIn();
    const socket = await TestSocket.open(token);
    await socket.hello();
    const closed = new Promise<number>((resolve) =>
      socket.socket.addEventListener("close", (event) => resolve(event.code)),
    );
    await api("/api/account", {
      method: "DELETE",
      token,
      body: { confirm: email },
    });
    expect(await closed).toBe(4404);
  });

  it("resets browsers after an import", async () => {
    const { token, user } = await signIn();
    const socket = await TestSocket.open(token);
    const before = await socket.hello();
    const imported = await api("/admin/import/workspace", {
      method: "POST",
      headers: { authorization: "Bearer test-admin-secret" },
      body: {
        userId: user.id,
        snapshot: {
          schema: before.schema?.spec,
          records: [
            {
              id: crypto.randomUUID(),
              entity: "tags",
              data: { name: "imported", createdAt: NOW },
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          links: [],
          views: [],
        },
      },
    });
    expect(imported.status).toBe(200);
    const pushed = merge(await socket.sync());
    expect(pushed.reset).toBe(true);
    expect(pushed.records.map((r) => r.data.name)).toEqual(["imported"]);
    socket.close();
  });
});

describe("import guard", () => {
  const snapshot = (schema: unknown, name: string) => ({
    schema,
    records: [
      {
        id: crypto.randomUUID(),
        entity: "tags",
        data: { name, createdAt: NOW },
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    links: [],
    views: [],
  });
  const importWorkspace = (userId: string, body: unknown, force = false) =>
    api("/admin/import/workspace", {
      method: "POST",
      headers: { authorization: "Bearer test-admin-secret" },
      body: { userId, snapshot: body, force },
    });

  it("re-imports freely, but won't overwrite work done since", async () => {
    const { token, user } = await signIn();
    const { schema } = (await api("/api/schema", { token })).body;
    expect(
      (await importWorkspace(user.id, snapshot(schema, "one"))).status,
    ).toBe(200);
    expect(
      (await importWorkspace(user.id, snapshot(schema, "two"))).status,
    ).toBe(200);
    await api("/api/entities/tags", {
      method: "POST",
      token,
      body: { data: { name: "new work", createdAt: NOW } },
    });
    const refused = await importWorkspace(user.id, snapshot(schema, "three"));
    expect(refused.status).toBe(409);
    const tags = await api("/api/entities/tags", { token });
    expect(tags.body.records.map((r: any) => r.name).sort()).toEqual([
      "new work",
      "two",
    ]);
    const forced = await importWorkspace(
      user.id,
      snapshot(schema, "four"),
      true,
    );
    expect(forced.status).toBe(200);
  });

  it("won't overwrite a workspace someone has already used", async () => {
    const { token, user } = await signIn();
    const { schema } = (await api("/api/schema", { token })).body;
    await api("/api/entities/tags", {
      method: "POST",
      token,
      body: { data: { name: "already here", createdAt: NOW } },
    });
    expect((await importWorkspace(user.id, snapshot(schema, "x"))).status).toBe(
      409,
    );
  });
});
