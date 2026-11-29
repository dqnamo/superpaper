import type { SyncStorage } from "./client";
import { emptyState } from "./memory";
import type { Changes, Mutation } from "./protocol";

/**
 * Where a SyncClient keeps the workspace between visits: IndexedDB in the
 * browser (one database per account), or memory in tests.
 */

const DB_PREFIX = "superpaper-sync-";
const STORES = ["meta", "records", "links", "views", "queues"] as const;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function open(name: string): Promise<IDBDatabase> {
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    for (const store of STORES) {
      if (db.objectStoreNames.contains(store)) continue;
      db.createObjectStore(
        store,
        store === "meta" || store === "queues" ? undefined : { keyPath: "id" },
      );
    }
  };
  return request(req);
}

const lockName = (clientId: string) => `superpaper-sync-client:${clientId}`;

/**
 * Holds a Web Lock for `clientId` until `release` is called. Returns false if
 * another tab holds it (that tab is alive and owns the queue).
 */
function holdLock(clientId: string): Promise<(() => void) | undefined> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    void locks.request(
      lockName(clientId),
      { ifAvailable: true },
      (lock) =>
        new Promise<void>((release) => {
          if (!lock) {
            resolve(undefined);
            release();
            return;
          }
          resolve(release);
        }),
    );
  });
}

export function idbStorage(userId: string, ownClientId: string): SyncStorage {
  const dbPromise = open(`${DB_PREFIX}${userId}`);
  const releases = new Map<string, () => void>();
  // This tab's own queue: hold its lock while the tab lives, so no other tab
  // adopts it.
  void holdLock(ownClientId).then((release) => {
    if (release) releases.set(ownClientId, release);
  });

  return {
    async load() {
      const db = await dbPromise;
      const tx = db.transaction(STORES, "readonly");
      const [version, schema, records, links, views, queueKeys, queueValues] =
        await Promise.all([
          request(tx.objectStore("meta").get("version")),
          request(tx.objectStore("meta").get("schema")),
          request(tx.objectStore("records").getAll()),
          request(tx.objectStore("links").getAll()),
          request(tx.objectStore("views").getAll()),
          request(tx.objectStore("queues").getAllKeys()),
          request(tx.objectStore("queues").getAll()),
        ]);
      const base = emptyState();
      if (schema && typeof version === "number") {
        base.version = version;
        base.schema = schema;
        for (const row of records) base.records.set(row.id, row);
        for (const row of links) base.links.set(row.id, row);
        for (const row of views) base.views.set(row.id, row);
      }
      const queues: Record<string, Mutation[]> = {};
      queueKeys.forEach((key, index) => {
        queues[String(key)] = queueValues[index] as Mutation[];
      });
      return { base, queues };
    },

    async saveChanges(changes: Changes, version: number, reset: boolean) {
      const db = await dbPromise;
      const tx = db.transaction(
        ["meta", "records", "links", "views"],
        "readwrite",
      );
      const records = tx.objectStore("records");
      const links = tx.objectStore("links");
      const views = tx.objectStore("views");
      if (reset) {
        records.clear();
        links.clear();
        views.clear();
      }
      for (const id of changes.deleted?.records ?? []) records.delete(id);
      for (const id of changes.deleted?.links ?? []) links.delete(id);
      for (const id of changes.deleted?.views ?? []) views.delete(id);
      for (const row of changes.records ?? []) records.put(row);
      for (const row of changes.links ?? []) links.put(row);
      for (const row of changes.views ?? []) views.put(row);
      const meta = tx.objectStore("meta");
      if (changes.schema) meta.put(changes.schema, "schema");
      meta.put(version, "version");
      await done(tx);
    },

    async saveQueue(clientId: string, mutations: Mutation[]) {
      const db = await dbPromise;
      const tx = db.transaction("queues", "readwrite");
      if (mutations.length) {
        tx.objectStore("queues").put(mutations, clientId);
      } else {
        tx.objectStore("queues").delete(clientId);
      }
      await done(tx);
      if (!mutations.length && clientId !== ownClientId) {
        // An adopted queue is finished; let it go.
        releases.get(clientId)?.();
        releases.delete(clientId);
      }
    },

    async adoptOrphans(clientIds: string[]) {
      const adopted: string[] = [];
      for (const clientId of clientIds) {
        const release = await holdLock(clientId);
        if (!release) continue;
        releases.set(clientId, release);
        adopted.push(clientId);
      }
      return adopted;
    },

    close() {
      for (const release of releases.values()) release();
      releases.clear();
      void dbPromise.then((db) => db.close()).catch(() => undefined);
    },
  };
}

/** Deletes every account's saved workspace from this browser (sign out). */
export async function dropSyncDatabases() {
  if (typeof indexedDB === "undefined") return;
  const databases = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    databases
      .map((info) => info.name)
      .filter((name): name is string => Boolean(name?.startsWith(DB_PREFIX)))
      .map((name) =>
        request(indexedDB.deleteDatabase(name)).catch(() => undefined),
      ),
  );
}
