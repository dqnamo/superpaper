import { beforeEach, describe, expect, it, vi } from "vitest";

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

import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  verifyApiKey,
} from "./api-key-store";

type ApiKeyRecord = {
  id: string;
  userId: string;
  name: string;
  keyHash: string;
  hint: string;
  createdAt: Date;
  revokedAt?: Date;
};

function memoryDb() {
  const records = new Map<string, ApiKeyRecord>();
  const apiKeys = new Proxy(
    {},
    {
      get: (_target, recordId: string) => ({
        update: (values: Omit<ApiKeyRecord, "id">) => ({ recordId, values }),
      }),
    },
  );
  const db = {
    tx: { apiKeys },
    transact: vi.fn(
      async ({
        recordId,
        values,
      }: {
        recordId: string;
        values: ApiKeyRecord;
      }) => {
        records.set(recordId, {
          ...records.get(recordId),
          ...values,
          id: recordId,
        } as ApiKeyRecord);
      },
    ),
    query: vi.fn(
      async (query: {
        apiKeys: {
          $: { where: Partial<ApiKeyRecord>; limit?: number };
        };
      }) => {
        const { where, limit } = query.apiKeys.$;
        const matches = [...records.values()].filter((record) =>
          Object.entries(where).every(
            ([field, value]) => record[field as keyof ApiKeyRecord] === value,
          ),
        );
        return { apiKeys: limit ? matches.slice(0, limit) : matches };
      },
    ),
  };
  return { db, records };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getServerEnv.mockReturnValue({ OAUTH_TOKEN_PEPPER: "test-pepper" });
});

describe("API key lifecycle", () => {
  it("creates, lists, verifies, and revokes a hashed credential", async () => {
    const { db, records } = memoryDb();
    mocks.controlDb.mockReturnValue(db);

    const created = await createApiKey("user-id", "  My   CLI  ");
    expect(created.key).toMatch(/^pp_[A-Za-z0-9_-]{43}$/);
    expect(created.apiKey).toMatchObject({ name: "My CLI" });
    expect([...records.values()][0].keyHash).not.toContain(created.key);
    await expect(listApiKeys("user-id")).resolves.toEqual([created.apiKey]);
    await expect(verifyApiKey(created.key)).resolves.toEqual({
      id: created.apiKey.id,
      userId: "user-id",
    });

    await expect(
      revokeApiKey("other-user", created.apiKey.id),
    ).rejects.toMatchObject({
      status: 404,
    });
    await revokeApiKey("user-id", created.apiKey.id);

    await expect(verifyApiKey(created.key)).resolves.toBeUndefined();
    await expect(listApiKeys("user-id")).resolves.toEqual([]);
  });
});
