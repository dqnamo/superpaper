// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const signInWithToken = vi.fn(async () => ({}));
const dataClient = { auth: { signInWithToken } };

vi.mock("@/lib/superlayer/client", () => ({
  superlayer: {
    useAuth: () => ({
      isLoading: false,
      error: undefined,
      // A fresh object every call, matching what Superlayer's hook does.
      user: {
        id: "control-user",
        email: "reader@example.com",
        refresh_token: "control-refresh-token",
      },
    }),
  },
}));
vi.mock("@/lib/superlayer/data-client", () => ({
  createDataClient: () => dataClient,
}));

import {
  useWorkspace,
  WorkspaceProvider,
} from "@/components/workspace-provider";

function Probe() {
  const { user, schema, dataClient: client } = useWorkspace();
  return (
    <div>
      Workspace ready for {user.email} with {schema.entities.length} entities
      {client ? " and a client" : ""}
    </div>
  );
}

function stubSession() {
  const request = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      appId: "tenant-app",
      refreshToken: "tenant-refresh-token",
      schema: { entities: [{ name: "notes", fields: [] }], links: [] },
    }),
  }));
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => {
  // Vitest runs without globals, so Testing Library's auto-cleanup is not
  // registered and renders would otherwise stack up in the document.
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("WorkspaceProvider tenant session lifecycle", () => {
  it("loads one tenant session when auth returns fresh user objects", async () => {
    const request = stubSession();

    const view = render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        view.getByText(/Workspace ready for reader@example.com/),
      ).toBeTruthy(),
    );
    view.rerender(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );
    await Promise.resolve();

    expect(request).toHaveBeenCalledTimes(1);
    expect(signInWithToken).toHaveBeenCalledTimes(1);
  });

  it("exposes the schema and client to descendants", async () => {
    stubSession();

    const view = render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() =>
      expect(view.getByText(/1 entities and a client/)).toBeTruthy(),
    );
  });

  it("holds children back until the session is ready", () => {
    // No fetch stub: the handshake never resolves, so nothing below renders.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );

    const view = render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    expect(view.queryByText(/Workspace ready/)).toBeNull();
    expect(view.getByText("Preparing your private database…")).toBeTruthy();
  });
});

describe("useWorkspace", () => {
  it("fails loudly outside a provider", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/inside a WorkspaceProvider/);
    consoleError.mockRestore();
  });
});
