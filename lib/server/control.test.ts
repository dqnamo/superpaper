import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifySessionToken: vi.fn(),
  verifyApiKey: vi.fn(),
}));

vi.mock("./auth", () => ({ verifySessionToken: mocks.verifySessionToken }));
vi.mock("./api-key-store", () => ({ verifyApiKey: mocks.verifyApiKey }));

import { HttpError, requireDataUser, requireUser } from "./control";

const API_KEY = `pp_${"a".repeat(43)}`;

function request(token?: string) {
  return new Request("https://superpaper.app/api/entities/notes", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifySessionToken.mockResolvedValue(undefined);
  mocks.verifyApiKey.mockResolvedValue(undefined);
});

describe("requireDataUser", () => {
  it("accepts a pp_ API key", async () => {
    mocks.verifyApiKey.mockResolvedValue({ id: "key-id", userId: "user-id" });

    await expect(requireDataUser(request(API_KEY))).resolves.toEqual({
      id: "user-id",
    });
    expect(mocks.verifyApiKey).toHaveBeenCalledWith(API_KEY);
    expect(mocks.verifySessionToken).not.toHaveBeenCalled();
  });

  it("rejects a revoked or unknown API key", async () => {
    await expect(requireDataUser(request(API_KEY))).rejects.toMatchObject({
      status: 401,
    });
  });

  it("accepts a browser session", async () => {
    mocks.verifySessionToken.mockResolvedValue({
      id: "user-id",
      email: "person@example.com",
    });

    await expect(requireDataUser(request("session-token"))).resolves.toEqual({
      id: "user-id",
    });
    expect(mocks.verifyApiKey).not.toHaveBeenCalled();
  });

  it("requires a bearer token", async () => {
    await expect(requireDataUser(request())).rejects.toBeInstanceOf(HttpError);
  });
});

describe("requireUser", () => {
  it("does not accept API keys", async () => {
    await expect(requireUser(request(API_KEY))).rejects.toMatchObject({
      status: 401,
    });
    expect(mocks.verifyApiKey).not.toHaveBeenCalled();
  });
});
