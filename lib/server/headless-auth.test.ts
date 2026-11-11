import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendSignInCode: vi.fn(),
  verifySignInCode: vi.fn(),
  createApiKey: vi.fn(),
}));

vi.mock("./auth", () => ({
  sendSignInCode: mocks.sendSignInCode,
  verifySignInCode: mocks.verifySignInCode,
}));
vi.mock("./api-key-store", () => ({ createApiKey: mocks.createApiKey }));

import {
  exchangeHeadlessMagicCode,
  requestHeadlessMagicCode,
} from "./headless-auth";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendSignInCode.mockResolvedValue({ sent: true });
  mocks.verifySignInCode.mockResolvedValue({
    user: { id: "user-id", email: "person@example.com" },
    created: true,
  });
  mocks.createApiKey.mockResolvedValue({
    key: "pp_secret",
    apiKey: { id: "key-id" },
  });
});

describe("headless API-key authentication", () => {
  it("sends a sign-in code without returning it", async () => {
    await expect(
      requestHeadlessMagicCode("Person@Example.com"),
    ).resolves.toEqual({ sent: true });
    expect(mocks.sendSignInCode).toHaveBeenCalledWith("Person@Example.com");
  });

  it("returns a named API key and whether the account is new", async () => {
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
    expect(mocks.verifySignInCode).toHaveBeenCalledWith(
      "person@example.com",
      "123456",
    );
    expect(mocks.createApiKey).toHaveBeenCalledWith("user-id", "CI");
  });

  it("uses a default key name and reports existing accounts", async () => {
    mocks.verifySignInCode.mockResolvedValue({
      user: { id: "user-id", email: "person@example.com" },
      created: false,
    });
    await expect(
      exchangeHeadlessMagicCode({ email: "person@example.com", code: "1" }),
    ).resolves.toMatchObject({ accountCreated: false });
    expect(mocks.createApiKey).toHaveBeenCalledWith(
      "user-id",
      "Headless API access",
    );
  });

  it("issues no key when the code is rejected", async () => {
    mocks.verifySignInCode.mockRejectedValue(new Error("invalid code"));
    await expect(
      exchangeHeadlessMagicCode({ email: "person@example.com", code: "1" }),
    ).rejects.toThrow("invalid code");
    expect(mocks.createApiKey).not.toHaveBeenCalled();
  });
});
