import { exports } from "cloudflare:workers";
import { expect } from "vitest";
import {
  type ClientMessage,
  type ServerMessage,
  SYNC_PROTOCOL,
} from "@/lib/sync/protocol";
import { ORIGIN } from "./helpers";

/** WebSockets to this Worker, for tests. */

export type SyncMessage = Extract<ServerMessage, { t: "sync" }>;

/** A sync socket with a queue of what the server sent. */
export class TestSocket {
  private queue: ServerMessage[] = [];
  private waiters: (() => void)[] = [];
  /** Settles with the close code once the server closes the socket. */
  readonly closed: Promise<number>;

  constructor(public socket: WebSocket) {
    this.closed = new Promise((resolve) => {
      socket.addEventListener("close", (event) => resolve(event.code));
    });
    socket.accept();
    socket.addEventListener("message", (event) => {
      this.queue.push(JSON.parse(event.data as string));
      for (const wake of this.waiters.splice(0)) wake();
    });
  }

  /** The upgrade response, for checking how a socket is refused. */
  static upgrade(token: string) {
    return exports.default.fetch(
      new Request(`${ORIGIN}/sync`, {
        headers: {
          upgrade: "websocket",
          "sec-websocket-protocol": `${SYNC_PROTOCOL}, ${token}`,
        },
      }),
    );
  }

  static async open(token: string) {
    const response = await TestSocket.upgrade(token);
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

export function merge(parts: SyncMessage[]) {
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

/**
 * A browser-shaped WebSocket that connects to this Worker in-process, so the
 * real SyncClient talks to the real Workspace object.
 */
export function socketClass(options: { offline?: () => boolean } = {}) {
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
