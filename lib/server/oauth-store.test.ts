import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashToken } from "@/lib/security/crypto";

const mocks = vi.hoisted(() => ({
  controlDb: vi.fn(),
  getServerEnv: vi.fn(),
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

vi.mock("./env", () => ({ getServerEnv: mocks.getServerEnv }));

import { rotateRefreshToken } from "./oauth-store";

const NOW = new Date("2026-08-20T12:00:00.000Z");
const ORIGIN = "https://projectpaper.test";
const PEPPER = "oauth-test-pepper";
const ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

type RecordValue = Record<string, unknown> & { id: string };
type Operation = {
  entity: keyof MemoryRecords;
  recordId: string;
  values: Record<string, unknown>;
};
type MemoryRecords = {
  oauthAccessTokens: Map<string, RecordValue>;
  oauthRefreshTokens: Map<string, RecordValue>;
  oauthRefreshUses: Map<string, RecordValue>;
};

function cloneRecords(records: MemoryRecords): MemoryRecords {
  return {
    oauthAccessTokens: new Map(
      [...records.oauthAccessTokens].map(([key, value]) => [key, { ...value }]),
    ),
    oauthRefreshTokens: new Map(
      [...records.oauthRefreshTokens].map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
    oauthRefreshUses: new Map(
      [...records.oauthRefreshUses].map(([key, value]) => [key, { ...value }]),
    ),
  };
}

function entityTransactions(entity: keyof MemoryRecords) {
  return new Proxy(
    {},
    {
      get: (_target, recordId: string) => ({
        update: (values: Record<string, unknown>): Operation => ({
          entity,
          recordId,
          values,
        }),
      }),
    },
  );
}

function memoryDb() {
  const records: MemoryRecords = {
    oauthAccessTokens: new Map(),
    oauthRefreshTokens: new Map(),
    oauthRefreshUses: new Map(),
  };
  let transactionFailure: Error | undefined;

  function applyOperation(target: MemoryRecords, operation: Operation) {
    const entity = target[operation.entity];
    if (
      ["oauthAccessTokens", "oauthRefreshTokens", "oauthRefreshUses"].includes(
        operation.entity,
      ) &&
      typeof operation.values.tokenHash === "string"
    ) {
      const duplicate = [...entity.values()].find(
        (record) =>
          record.id !== operation.recordId &&
          record.tokenHash === operation.values.tokenHash,
      );
      if (duplicate) throw new Error("unique constraint failed");
    }
    entity.set(operation.recordId, {
      ...entity.get(operation.recordId),
      ...operation.values,
      id: operation.recordId,
    });
  }

  const db = {
    tx: {
      oauthAccessTokens: entityTransactions("oauthAccessTokens"),
      oauthRefreshTokens: entityTransactions("oauthRefreshTokens"),
      oauthRefreshUses: entityTransactions("oauthRefreshUses"),
    },
    transact: vi.fn(async (input: Operation | Operation[]) => {
      if (transactionFailure) {
        const error = transactionFailure;
        transactionFailure = undefined;
        throw error;
      }
      const next = cloneRecords(records);
      for (const operation of Array.isArray(input) ? input : [input]) {
        applyOperation(next, operation);
      }
      for (const entity of Object.keys(records) as (keyof MemoryRecords)[]) {
        records[entity].clear();
        for (const [key, value] of next[entity]) {
          records[entity].set(key, value);
        }
      }
    }),
    query: vi.fn(async (query: Record<string, unknown>) => {
      if (!("oauthRefreshTokens" in query)) {
        throw new Error("Unexpected test query");
      }
      const config = query.oauthRefreshTokens as {
        $: { where: Record<string, unknown>; limit?: number };
      };
      const matches = [...records.oauthRefreshTokens.values()].filter(
        (record) =>
          Object.entries(config.$.where).every(
            ([field, value]) => record[field] === value,
          ),
      );
      return {
        oauthRefreshTokens: config.$.limit
          ? matches.slice(0, config.$.limit)
          : matches,
      };
    }),
  };

  return {
    db,
    records,
    failNextTransaction(error = new Error("database unavailable")) {
      transactionFailure = error;
    },
    addRefreshToken({
      id,
      token,
      clientId,
      familyId,
    }: {
      id: string;
      token: string;
      clientId: string;
      familyId: string;
    }) {
      records.oauthRefreshTokens.set(id, {
        id,
        tokenHash: hashToken(token, PEPPER),
        familyId,
        userId: `user-${familyId}`,
        clientId,
        scopes: ["schema:read", "data:read"],
        resource: `${ORIGIN}/mcp`,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
      });
    },
  };
}

function refresh(refreshToken: string, clientId: string) {
  return rotateRefreshToken({
    refreshToken,
    clientId,
    resource: `${ORIGIN}/mcp`,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  mocks.getServerEnv.mockReturnValue({
    APP_ORIGIN: ORIGIN,
    OAUTH_TOKEN_PEPPER: PEPPER,
    DATA_APP_ENCRYPTION_KEY: ENCRYPTION_KEY,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("OAuth refresh-token rotation", () => {
  it("returns the same encrypted response for an immediate retry", async () => {
    const state = memoryDb();
    state.addRefreshToken({
      id: "refresh-a",
      token: "original-token",
      clientId: "client-a",
      familyId: "family-a",
    });
    mocks.controlDb.mockReturnValue(state.db);

    const first = await refresh("original-token", "client-a");
    const retry = await refresh("original-token", "client-a");

    expect(retry).toEqual(first);
    expect(state.records.oauthAccessTokens.size).toBe(1);
    expect(state.records.oauthRefreshTokens.size).toBe(2);
    expect(state.records.oauthRefreshUses.size).toBe(1);
    const original = state.records.oauthRefreshTokens.get("refresh-a");
    expect(original?.encryptedRetryResponse).not.toContain(first.access_token);
    expect(original?.encryptedRetryResponse).not.toContain(first.refresh_token);
  });

  it("makes concurrent refreshes converge on one replacement", async () => {
    const state = memoryDb();
    state.addRefreshToken({
      id: "refresh-a",
      token: "original-token",
      clientId: "client-a",
      familyId: "family-a",
    });
    mocks.controlDb.mockReturnValue(state.db);

    const [first, second] = await Promise.all([
      refresh("original-token", "client-a"),
      refresh("original-token", "client-a"),
    ]);

    expect(second).toEqual(first);
    expect(state.records.oauthAccessTokens.size).toBe(1);
    expect(state.records.oauthRefreshTokens.size).toBe(2);
    expect(state.records.oauthRefreshUses.size).toBe(1);
  });

  it("keeps the original token usable after an infrastructure failure", async () => {
    const state = memoryDb();
    state.addRefreshToken({
      id: "refresh-a",
      token: "original-token",
      clientId: "client-a",
      familyId: "family-a",
    });
    state.failNextTransaction();
    mocks.controlDb.mockReturnValue(state.db);

    await expect(refresh("original-token", "client-a")).rejects.toThrow(
      "database unavailable",
    );
    expect(state.records.oauthRefreshTokens.get("refresh-a")?.rotatedAt).toBe(
      undefined,
    );
    expect(state.records.oauthAccessTokens.size).toBe(0);

    await expect(refresh("original-token", "client-a")).resolves.toMatchObject({
      token_type: "Bearer",
      expires_in: 3600,
    });
  });

  it("revokes a family when an old token is reused after the grace period", async () => {
    const state = memoryDb();
    state.addRefreshToken({
      id: "refresh-a",
      token: "original-token",
      clientId: "client-a",
      familyId: "family-a",
    });
    mocks.controlDb.mockReturnValue(state.db);

    const replacement = await refresh("original-token", "client-a");
    vi.advanceTimersByTime(30_001);

    await expect(refresh("original-token", "client-a")).rejects.toMatchObject({
      status: 400,
      message: "invalid_grant",
    });
    expect(
      [...state.records.oauthRefreshTokens.values()].every(
        (record) => record.revokedAt instanceof Date,
      ),
    ).toBe(true);
    await expect(
      refresh(replacement.refresh_token, "client-a"),
    ).rejects.toMatchObject({ status: 400, message: "invalid_grant" });
  });

  it("isolates replay revocation to one authorization family", async () => {
    const state = memoryDb();
    state.addRefreshToken({
      id: "refresh-a",
      token: "token-a",
      clientId: "client-a",
      familyId: "family-a",
    });
    state.addRefreshToken({
      id: "refresh-b",
      token: "token-b",
      clientId: "client-b",
      familyId: "family-b",
    });
    mocks.controlDb.mockReturnValue(state.db);

    await refresh("token-a", "client-a");
    vi.advanceTimersByTime(30_001);
    await expect(refresh("token-a", "client-a")).rejects.toMatchObject({
      status: 400,
      message: "invalid_grant",
    });

    await expect(refresh("token-b", "client-b")).resolves.toMatchObject({
      token_type: "Bearer",
    });
    expect(state.records.oauthRefreshTokens.get("refresh-b")?.revokedAt).toBe(
      undefined,
    );
  });
});
