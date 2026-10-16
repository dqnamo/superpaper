import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  controlDb: vi.fn(),
  createApp: vi.fn(),
}));

vi.mock("./control", () => ({
  controlDb: mocks.controlDb,
  HttpError: class HttpError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock("./env", () => ({
  getServerEnv: () => ({ DATA_APP_ENCRYPTION_KEY: "key" }),
}));

vi.mock("./platform", () => ({
  platformApi: () => ({ createApp: mocks.createApp }),
}));

vi.mock("@/lib/security/crypto", () => ({
  encryptSecret: (value: string) => `enc:${value}`,
  decryptSecret: (value: string) => value.replace(/^enc:/, ""),
}));

type Row = Record<string, unknown> & { id: string };
type Op = { entity: string; recordId: string; values: Record<string, unknown> };

/** In-memory control app that enforces the unique `claimKey` like Superlayer. */
function memoryDb() {
  const tables: Record<string, Map<string, Row>> = {
    dataApps: new Map(),
    dataAppClaims: new Map(),
  };
  const table = (entity: string) =>
    new Proxy(
      {},
      {
        get: (_target, recordId: string) => ({
          update: (values: Record<string, unknown>): Op => ({
            entity,
            recordId,
            values,
          }),
        }),
      },
    );
  const db = {
    tx: { dataApps: table("dataApps"), dataAppClaims: table("dataAppClaims") },
    query: vi.fn(
      async (q: { dataApps: { $: { where: { userId: string } } } }) => {
        await Promise.resolve();
        const { userId } = q.dataApps.$.where;
        return {
          dataApps: [...tables.dataApps.values()].filter(
            (row) => row.userId === userId,
          ),
        };
      },
    ),
    transact: vi.fn(async (input: Op | Op[]) => {
      await Promise.resolve();
      const ops = Array.isArray(input) ? input : [input];
      for (const op of ops) {
        const key = op.values.claimKey;
        if (
          key !== undefined &&
          [...tables.dataAppClaims.values()].some(
            (row) => row.claimKey === key && row.id !== op.recordId,
          )
        ) {
          throw new Error("record-not-unique");
        }
      }
      for (const op of ops) {
        const rows = tables[op.entity];
        rows.set(op.recordId, {
          ...rows.get(op.recordId),
          ...op.values,
          id: op.recordId,
        });
      }
    }),
  };
  return { db, tables };
}

/** Loads a fresh copy of the module, like a separate server instance. */
async function loadInstance() {
  vi.resetModules();
  return import("./tenant");
}

describe("ensureTenant provisioning", () => {
  let memory: ReturnType<typeof memoryDb>;

  beforeEach(() => {
    vi.useRealTimers();
    memory = memoryDb();
    mocks.controlDb.mockReset().mockReturnValue(memory.db);
    let count = 0;
    mocks.createApp.mockReset().mockImplementation(async () => {
      count += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { app: { id: `app-${count}`, adminToken: `token-${count}` } };
    });
  });

  it("creates one app when separate server instances race", async () => {
    const first = await loadInstance();
    const second = await loadInstance();

    const [a, b] = await Promise.all([
      first.ensureTenant("user-1"),
      second.ensureTenant("user-1"),
    ]);

    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(a).toEqual({
      userId: "user-1",
      appId: "app-1",
      adminToken: "token-1",
    });
    expect(b).toEqual(a);
  });

  it("takes over a provisioning claim abandoned by a crashed server", async () => {
    memory.tables.dataApps.set("record-1", {
      id: "record-1",
      userId: "user-1",
      status: "provisioning",
      updatedAt: new Date(Date.now() - 10 * 60_000),
    });
    const { ensureTenant } = await loadInstance();

    const tenant = await ensureTenant("user-1");

    expect(mocks.createApp).toHaveBeenCalledTimes(1);
    expect(tenant.appId).toBe("app-1");
    expect(memory.tables.dataApps.get("record-1")).toMatchObject({
      status: "ready",
      provisionAttempt: 1,
    });
  });

  it("waits instead of creating a second app while a claim is live", async () => {
    vi.useFakeTimers();
    memory.tables.dataApps.set("record-1", {
      id: "record-1",
      userId: "user-1",
      status: "provisioning",
      provisionAttempt: 1,
      updatedAt: new Date(),
    });
    const { ensureTenant } = await loadInstance();

    const result = ensureTenant("user-1");
    const assertion = expect(result).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(6_000);
    await assertion;
    expect(mocks.createApp).not.toHaveBeenCalled();
  });

  it("retries with a new claim after a failed attempt", async () => {
    memory.tables.dataApps.set("record-1", {
      id: "record-1",
      userId: "user-1",
      status: "error",
      provisionAttempt: 1,
      updatedAt: new Date(),
    });
    memory.tables.dataAppClaims.set("claim-1", {
      id: "claim-1",
      claimKey: "user-1:1",
    });
    const { ensureTenant } = await loadInstance();

    const tenant = await ensureTenant("user-1");

    expect(tenant.appId).toBe("app-1");
    expect(memory.tables.dataApps.get("record-1")).toMatchObject({
      status: "ready",
      provisionAttempt: 2,
    });
  });

  it("never re-provisions an account that is being deleted", async () => {
    memory.tables.dataApps.set("record-1", {
      id: "record-1",
      userId: "user-1",
      appId: "app-old",
      encryptedAdminToken: "enc:token-old",
      status: "deleting",
      provisionAttempt: 1,
      updatedAt: new Date(),
    });
    const { ensureTenant, resolveTenant } = await loadInstance();

    await expect(ensureTenant("user-1")).rejects.toMatchObject({
      status: 410,
    });
    await expect(resolveTenant("user-1")).rejects.toMatchObject({
      status: 410,
    });
    expect(mocks.createApp).not.toHaveBeenCalled();
  });
});
