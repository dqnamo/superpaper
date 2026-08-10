// @vitest-environment jsdom

import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const signInWithToken = vi.fn(async () => ({}));
const dataClient = { auth: { signInWithToken } };

vi.mock("next/navigation", () => ({ usePathname: () => "/entities/notes" }));
vi.mock("@/lib/instant/client", () => ({
  instant: {
    useAuth: () => ({
      isLoading: false,
      error: undefined,
      user: {
        id: "control-user",
        email: "reader@example.com",
        refresh_token: "control-refresh-token",
      },
    }),
  },
}));
vi.mock("@/lib/instant/data-client", () => ({
  createDataClient: () => dataClient,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: () => <div>Workspace ready</div>,
}));

import { AppRoot } from "@/components/app-root";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AppRoot tenant session lifecycle", () => {
  it("loads one tenant session when auth returns fresh user objects", async () => {
    const request = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        appId: "tenant-app",
        refreshToken: "tenant-refresh-token",
        schema: { entities: [], links: [] },
      }),
    }));
    vi.stubGlobal("fetch", request);

    const view = render(<AppRoot />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.getByText("Workspace ready")).toBeTruthy());
    view.rerender(<AppRoot />);
    await Promise.resolve();

    expect(request).toHaveBeenCalledTimes(1);
    expect(signInWithToken).toHaveBeenCalledTimes(1);
  });
});
