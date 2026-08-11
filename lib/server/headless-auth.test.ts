import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMagicCode: vi.fn(),
  checkMagicCode: vi.fn(),
  createApiKey: vi.fn(),
  ensureTenant: vi.fn(),
}));

vi.mock("./control", () => ({
  controlDb: () => ({
    auth: {
      sendMagicCode: mocks.sendMagicCode,
      checkMagicCode: mocks.checkMagicCode,
    },
  }),
  HttpError: class HttpError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("./api-key-store", () => ({ createApiKey: mocks.createApiKey }));
vi.mock("./tenant", () => ({ ensureTenant: mocks.ensureTenant }));

import {
  exchangeHeadlessMagicCode,
  requestHeadlessMagicCode,
} from "./headless-auth";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendMagicCode.mockResolvedValue({ code: "server-only-code" });
  mocks.checkMagicCode.mockResolvedValue({
    user: { id: "user-id", email: "person@example.com" },
    created: true,
  });
  mocks.createApiKey.mockResolvedValue({
    key: "pp_secret",
    apiKey: { id: "key-id" },
  });
});

describe("headless API-key authentication", () => {
  it("sends a magic code without returning it", async () => {
    await expect(
      requestHeadlessMagicCode("Person@Example.com"),
    ).resolves.toEqual({ sent: true });
    expect(mocks.sendMagicCode).toHaveBeenCalledWith("person@example.com");
  });

  it("provisions new accounts and returns a named API key", async () => {
    await expect(
      exchangeHeadlessMagicCode({
        email: "person@example.com",
        code: "123456",
        name: "CI",
      }),
    ).resolves.toEqual({
      key: "pp_secret",
      apiKey: { id: "key-id" },
      accountCreated: true,
    });
    expect(mocks.checkMagicCode).toHaveBeenCalledWith(
      "person@example.com",
      "123456",
    );
    expect(mocks.ensureTenant).toHaveBeenCalledWith(
      "user-id",
      "person@example.com",
    );
    expect(mocks.createApiKey).toHaveBeenCalledWith("user-id", "CI");
  });
});
