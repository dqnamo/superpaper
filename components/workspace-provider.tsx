"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { SchemaSpec } from "@/lib/schema/spec";
import { superlayer } from "@/lib/superlayer/client";
import {
  createDataClient,
  type DataClient,
} from "@/lib/superlayer/data-client";
import { AuthScreen } from "./auth-screen";
import { Spinner } from "./ui/status";

export type WorkspaceUser = {
  id: string;
  email?: string | null;
  refresh_token: string;
};

export type WorkspaceSession = {
  user: WorkspaceUser;
  schema: SchemaSpec;
  dataClient: DataClient;
  setSchema: (schema: SchemaSpec) => void;
};

const WorkspaceContext = createContext<WorkspaceSession | null>(null);

export function useWorkspace(): WorkspaceSession {
  const session = useContext(WorkspaceContext);
  if (!session) {
    throw new Error("useWorkspace must be used inside a WorkspaceProvider.");
  }
  return session;
}

/** The tenant Superlayer client, already signed in to the caller's data app. */
export function useUserDB(): DataClient {
  return useWorkspace().dataClient;
}

/**
 * Inject a session directly. Used by the e2e harness and unit tests, which
 * supply a fake client instead of running the real handshake.
 */
export function WorkspaceSessionProvider({
  value,
  children,
}: {
  value: WorkspaceSession;
  children: ReactNode;
}) {
  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center">{children}</main>
  );
}

/**
 * Establishes the workspace session once, above the router.
 *
 * The control app authenticates the person; `/api/data-session` exchanges that
 * for a token scoped to their own data app. Both Superlayer clients live here, in
 * the layout, so navigating between pages never reconnects them. Nothing below
 * this provider renders until the session is ready, which is what lets
 * `useWorkspace` return a non-null value.
 */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const auth = superlayer.useAuth();
  const userId = auth.user?.id;
  const email = auth.user?.email;
  const controlRefreshToken = auth.user?.refresh_token;
  const [session, setSession] = useState<{
    schema: SchemaSpec;
    dataClient: DataClient;
  }>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userId || !controlRefreshToken) {
      setSession(undefined);
      setError("");
      return;
    }
    let active = true;
    (async () => {
      try {
        const result = await apiRequest<{
          appId: string;
          refreshToken: string;
          schema: SchemaSpec;
        }>(controlRefreshToken, "/api/data-session", { method: "POST" });
        const dataClient = createDataClient(result.appId);
        await dataClient.auth.signInWithToken(result.refreshToken);
        if (active) setSession({ schema: result.schema, dataClient });
      } catch (caught) {
        // 410: the account is gone (the server may have just finished an
        // interrupted deletion), so end the session instead of showing an error.
        if (caught instanceof ApiError && caught.status === 410) {
          await superlayer.auth.signOut();
          return;
        }
        if (active) {
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load your database.",
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [controlRefreshToken, userId]);

  // Keyed on primitives so a fresh user object from `useAuth` does not churn
  // every consumer of the context.
  const value = useMemo<WorkspaceSession | null>(() => {
    if (!userId || !controlRefreshToken || !session) return null;
    return {
      user: { id: userId, email, refresh_token: controlRefreshToken },
      schema: session.schema,
      dataClient: session.dataClient,
      setSchema: (schema: SchemaSpec) =>
        setSession((current) => (current ? { ...current, schema } : current)),
    };
  }, [controlRefreshToken, email, session, userId]);

  if (auth.isLoading)
    return (
      <Centered>
        <Spinner className="size-6" />
      </Centered>
    );
  if (auth.error)
    return (
      <main className="grid min-h-screen place-items-center p-6 text-sm text-red-10">
        {auth.error.message}
      </main>
    );
  if (!auth.user) return <AuthScreen />;
  if (error)
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <div className="max-w-md rounded-xl border border-red-7 bg-red-3 p-5">
          <h1 className="font-semibold">Superpaper could not start</h1>
          <p className="mt-2 text-sm text-red-10">{error}</p>
          <button
            type="button"
            className="mt-5 text-sm underline"
            onClick={() => location.reload()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  if (!value)
    return (
      <Centered>
        <div className="flex items-center gap-3 text-sm text-grayscale-10">
          <Spinner />
          Preparing your private database…
        </div>
      </Centered>
    );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}
