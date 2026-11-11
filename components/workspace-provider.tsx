"use client";

import { Zero } from "@rocicorp/zero";
import { useQuery, ZeroProvider } from "@rocicorp/zero/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, apiRequest } from "@/lib/api-client";
import { auth } from "@/lib/auth/client";
import {
  createDataClient,
  type DataClient,
  type WorkspaceData,
} from "@/lib/data/client";
import { createDataset } from "@/lib/data/engine";
import type { SchemaSpec } from "@/lib/schema/spec";
import { mutators } from "@/lib/zero/mutators";
import { queries } from "@/lib/zero/queries";
import { schema as zeroSchema } from "@/lib/zero/schema";
import { AuthScreen } from "./auth-screen";
import { Spinner } from "./ui/status";

export type WorkspaceUser = {
  id: string;
  email?: string | null;
  /** Session token for API calls. */
  token: string;
};

export type WorkspaceSession = {
  user: WorkspaceUser;
  schema: SchemaSpec;
  dataClient: DataClient;
  setSchema: (schema: SchemaSpec) => void;
};

const WorkspaceContext = createContext<WorkspaceSession | null>(null);
const WorkspaceDataContext = createContext<WorkspaceData | null>(null);

export function useWorkspace(): WorkspaceSession {
  const session = useContext(WorkspaceContext);
  if (!session) {
    throw new Error("useWorkspace must be used inside a WorkspaceProvider.");
  }
  return session;
}

/** The workspace data client, already connected to zero-cache. */
export function useUserDB(): DataClient {
  return useWorkspace().dataClient;
}

function useWorkspaceData(): WorkspaceData {
  const data = useContext(WorkspaceDataContext);
  if (!data) throw new Error("Workspace data is not available here.");
  return data;
}

/**
 * Inject a session directly. Used by the e2e harness and unit tests, which
 * supply a fake client instead of connecting to zero-cache.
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
 * After sign-in, one Zero client syncs the person's schema, records, links
 * and views into the browser (IndexedDB), and every page reads from that
 * local copy. Nothing below this provider renders until the first sync is
 * ready, which is what lets `useWorkspace` return a non-null value.
 */
export function WorkspaceProvider({
  cacheURL,
  children,
}: {
  cacheURL: string;
  children: ReactNode;
}) {
  const state = auth.useAuth();
  const user = state.user;
  const [initialSchema, setInitialSchema] = useState<SchemaSpec>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) {
      setInitialSchema(undefined);
      setError("");
      return;
    }
    let active = true;
    apiRequest<{ schema: SchemaSpec }>(user.token, "/api/session")
      .then((result) => {
        if (active) setInitialSchema(result.schema);
      })
      .catch((caught) => {
        if (caught instanceof ApiError && caught.status === 401) {
          auth.expire();
          return;
        }
        if (active) {
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load your workspace.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [user]);

  const zero = useMemo(() => {
    if (!user) return null;
    return new Zero({
      cacheURL,
      userID: user.id,
      auth: user.token,
      schema: zeroSchema,
      mutators,
      context: { userId: user.id },
      kvStore: "idb",
    });
  }, [cacheURL, user]);

  useEffect(() => {
    return () => {
      void zero?.close();
    };
  }, [zero]);

  if (state.isLoading)
    return (
      <Centered>
        <Spinner className="size-6" />
      </Centered>
    );
  if (state.error)
    return (
      <main className="grid min-h-screen place-items-center p-6 text-sm text-red-10">
        {state.error.message}
      </main>
    );
  if (!user || !zero) return <AuthScreen />;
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
  if (!initialSchema)
    return (
      <Centered>
        <div className="flex items-center gap-3 text-sm text-grayscale-10">
          <Spinner />
          Opening your workspace…
        </div>
      </Centered>
    );

  return (
    <ZeroProvider zero={zero}>
      <SyncedWorkspace zero={zero} user={user} initialSchema={initialSchema}>
        {children}
      </SyncedWorkspace>
    </ZeroProvider>
  );
}

function SyncedWorkspace({
  zero,
  user,
  initialSchema,
  children,
}: {
  zero: Zero;
  user: WorkspaceUser;
  initialSchema: SchemaSpec;
  children: ReactNode;
}) {
  const [schemaRow] = useQuery(queries.workspace.schema());
  const [records, recordsResult] = useQuery(queries.workspace.records());
  const [links] = useQuery(queries.workspace.links());
  const [views] = useQuery(queries.workspace.views());
  const [override, setOverride] = useState<{
    spec: SchemaSpec;
    at: number;
  }>();
  const [serverError, setServerError] = useState("");

  // The synced schema is the truth; a just-applied schema wins only until
  // its own row arrives.
  const schema =
    override && (!schemaRow || override.at > schemaRow.updatedAt)
      ? override.spec
      : ((schemaRow?.spec as SchemaSpec | undefined) ?? initialSchema);

  const dataset = useMemo(
    () =>
      createDataset(
        records.map((record) => ({
          id: record.id,
          entity: record.entity,
          data: record.data as Record<string, unknown>,
          createdAt: record.createdAt,
        })),
        links,
      ),
    [records, links],
  );

  const data = useMemo<WorkspaceData>(
    () => ({
      schema,
      dataset,
      views: views as unknown as Record<string, unknown>[],
      isLoading: recordsResult.type === "unknown" && records.length === 0,
    }),
    [schema, dataset, views, recordsResult.type, records.length],
  );
  const latest = useRef(data);
  latest.current = data;

  const reportServerError = useCallback((message: string) => {
    setServerError(message);
  }, []);

  const dataClient = useMemo(
    () =>
      createDataClient(
        zero,
        () => latest.current,
        useWorkspaceData,
        reportServerError,
      ),
    [zero, reportServerError],
  );

  const session = useMemo<WorkspaceSession>(
    () => ({
      user,
      schema,
      dataClient,
      setSchema: (spec: SchemaSpec) => setOverride({ spec, at: Date.now() }),
    }),
    [user, schema, dataClient],
  );

  return (
    <WorkspaceDataContext.Provider value={data}>
      <WorkspaceContext.Provider value={session}>
        {serverError ? (
          <div
            role="alert"
            className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 border-b border-red-7 bg-red-3 px-4 py-2 text-sm text-red-11"
          >
            <span>A change was undone: {serverError}</span>
            <button
              type="button"
              className="underline"
              onClick={() => setServerError("")}
            >
              Dismiss
            </button>
          </div>
        ) : null}
        {children}
      </WorkspaceContext.Provider>
    </WorkspaceDataContext.Provider>
  );
}
