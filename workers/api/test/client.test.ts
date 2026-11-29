import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { SyncClient, type SyncStorage } from "@/lib/sync/client";
import { memoryStorage } from "@/lib/sync/memory-storage";
import { api, NOW, ORIGIN, signIn } from "./helpers";

/**
 * A browser-shaped WebSocket that connects to this Worker in-process, so the
 * real SyncClient talks to the real Workspace object.
 */
function socketClass(options: { offline?: () => boolean } = {}) {
  return class TestWebSocket extends EventTarget {
    readyState = 0;
    private socket?: WebSocket;

    constructor(url: string, protocols: string[]) {
      super();
      void this.start(url, protocols);
    }

    private async start(url: string, protocols: string[]) {
      // Like a browser, report nothing until the caller has its listeners.
      await Promise.resolve();
      if (options.offline?.()) {
        this.readyState = 3;
        this.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }));
        return;
      }
      const response = await exports.default.fetch(
        new Request(url.replace("wss://", "https://"), {
          headers: {
            upgrade: "websocket",
            "sec-websocket-protocol": protocols.join(", "),
          },
        }),
      );
      const socket = response.webSocket;
      if (!socket) {
        this.readyState = 3;
        this.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }));
        return;
      }
      socket.accept();
      this.socket = socket;
      socket.addEventListener("message", (event) => {
        this.dispatchEvent(
          Object.assign(new Event("message"), { data: event.data }),
        );
      });
      socket.addEventListener("close", (event) => {
        this.readyState = 3;
        this.dispatchEvent(
          Object.assign(new Event("close"), { code: event.code }),
        );
      });
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }

    send(data: string) {
      this.socket?.send(data);
    }

    close(code?: number, reason?: string) {
      this.readyState = 3;
      this.socket?.close(code, reason);
    }
  } as unknown as typeof WebSocket;
}

function client(
  token: string,
  storage: SyncStorage = memoryStorage(),
  extra: Partial<ConstructorParameters<typeof SyncClient>[0]> = {},
) {
  return new SyncClient({
    url: "wss://superpaper.test/sync",
    token,
    storage,
    WebSocket: socketClass(),
    ...extra,
  });
}

async function until(check: () => boolean, label = "condition") {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const titles = (sync: SyncClient) =>
  [...sync.getSnapshot().state.records.values()]
    .filter((row) => row.entity === "notes")
    .map((row) => row.data.title)
    .sort();

function upsert(id: string, title: string) {
  return {
    operations: [
      {
        action: "upsert",
        entity: "notes",
        id,
        data: { title, createdAt: NOW, updatedAt: NOW },
      },
    ],
  };
}

describe("SyncClient against a Workspace", () => {
  it("shows a change at once, confirms it, and syncs it to another tab", async () => {
    const { token } = await signIn();
    const a = client(token);
    const b = client(token);
    await Promise.all([a.whenReady(), b.whenReady()]);
    await until(() => a.getSnapshot().status === "online", "online");

    const result = a.mutate("data.transact", upsert(crypto.randomUUID(), "Hi"));
    expect(await result.client).toEqual({ type: "ok" });
    expect(titles(a)).toEqual(["Hi"]); // before the server answers
    expect(await result.server).toEqual({ type: "ok" });
    await until(() => titles(b).length === 1, "tab B");
    expect(titles(b)).toEqual(["Hi"]);
    a.close();
    b.close();
  });

  it("refuses locally invalid changes without sending them", async () => {
    const { token } = await signIn();
    const sync = client(token);
    await sync.whenReady();
    const result = sync.mutate("data.transact", {
      operations: [{ action: "create", entity: "notes", data: {} }],
    });
    expect((await result.client).type).toBe("error");
    expect((await result.server).type).toBe("error");
    expect(titles(sync)).toEqual([]);
    sync.close();
  });

  it("rolls back a change the server rejects", async () => {
    const { token } = await signIn();
    const storage = memoryStorage();
    const first = client(token, storage);
    await first.whenReady();
    await until(() => first.getSnapshot().status === "online", "online");
    first.close();
    storage.shared.alive.clear();

    // While this browser is offline, someone else takes the name.
    await api("/api/entities/tags", {
      method: "POST",
      token,
      body: { data: { name: "taken", createdAt: NOW } },
    });
    let offline = true;
    const rejections: string[] = [];
    const stale = client(token, storage, {
      WebSocket: socketClass({ offline: () => offline }),
      onRejected: (message) => rejections.push(message),
    });
    await stale.whenReady();
    const result = stale.mutate("data.transact", {
      operations: [
        {
          action: "upsert",
          entity: "tags",
          id: crypto.randomUUID(),
          data: { name: "taken", createdAt: NOW },
        },
      ],
    });
    // Its own copy doesn't know, so the change shows at once...
    expect(await result.client).toEqual({ type: "ok" });
    const tags = () =>
      [...stale.getSnapshot().state.records.values()].filter(
        (row) => row.entity === "tags",
      );
    expect(tags()).toHaveLength(1);
    const mine = tags()[0].id;

    // ...and is undone once the server has its say.
    offline = false;
    const server = await result.server;
    expect(server.type).toBe("error");
    expect(rejections.join(" ")).toMatch(/already has name/);
    await until(() => tags().length === 1 && tags()[0].id !== mine, "rollback");
    stale.close();
  });

  it("keeps changes made offline and sends them from the next visit", async () => {
    const { token } = await signIn();
    const storage = memoryStorage();
    let offline = false;
    const first = client(token, storage, {
      WebSocket: socketClass({ offline: () => offline }),
    });
    await first.whenReady();
    await until(() => first.getSnapshot().status === "online", "online");
    first.close();

    // Offline: the copy opens from storage and takes changes.
    offline = true;
    const away = client(token, storage, {
      WebSocket: socketClass({ offline: () => offline }),
    });
    await away.whenReady();
    expect(away.getSnapshot().ready).toBe(true);
    const result = away.mutate(
      "data.transact",
      upsert(crypto.randomUUID(), "Written offline"),
    );
    expect(await result.client).toEqual({ type: "ok" });
    expect(titles(away)).toEqual(["Written offline"]);
    expect(Object.values(storage.shared.queues).flat()).toHaveLength(1);
    away.close();
    storage.shared.alive.clear(); // that tab is gone

    // Back online, a new tab adopts the queue and sends it.
    offline = false;
    const back = client(token, storage);
    await back.whenReady();
    await until(
      () => Object.keys(storage.shared.queues).length === 0,
      "queue drained",
    );
    const listed = await api("/api/entities/notes", { token });
    expect(listed.body.records.map((r: any) => r.title)).toEqual([
      "Written offline",
    ]);
    expect(titles(back)).toEqual(["Written offline"]);
    back.close();
  });

  it("resumes from its saved version instead of starting over", async () => {
    const { token } = await signIn();
    const storage = memoryStorage();
    const first = client(token, storage);
    await first.whenReady();
    await first.mutate("data.transact", upsert(crypto.randomUUID(), "One"))
      .server;
    const version = storage.shared.base.version;
    first.close();

    await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: { title: "Two", createdAt: NOW, updatedAt: NOW } },
    });
    const second = client(token, storage);
    await second.whenReady();
    expect(titles(second)).toEqual(["One"]); // from storage, immediately
    await until(() => titles(second).length === 2, "delta");
    expect(storage.shared.base.version).toBeGreaterThan(version);
    second.close();
  });

  it("signs out when the account is deleted", async () => {
    const { token, email } = await signIn();
    let unauthorized = false;
    const sync = client(token, memoryStorage(), {
      onUnauthorized: () => {
        unauthorized = true;
      },
    });
    await sync.whenReady();
    await until(() => sync.getSnapshot().status === "online", "online");
    await api("/api/account", {
      method: "DELETE",
      token,
      body: { confirm: email },
    });
    await until(() => unauthorized, "unauthorized");
    sync.close();
  });

  it("uses the app origin for sockets", () => {
    expect(ORIGIN).toBe("https://superpaper.test");
  });
});
