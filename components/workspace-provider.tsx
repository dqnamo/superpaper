import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation } from "react-router";
import { ApiError, apiRequest } from "@/lib/api-client";
import { auth } from "@/lib/auth/client";
import {
  createDataClient,
  type DataClient,
  type WorkspaceData,
} from "@/lib/data/client";
import { createDataset } from "@/lib/data/engine";
import type { SchemaSpec } from "@/lib/schema/spec";
import { SyncClient } from "@/lib/sync/client";
import { idbStorage } from "@/lib/sync/storage";
import { AuthScreen } from "./auth-screen";
import { LandingPage } from "./landing-page";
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

/** The workspace data client, already synced. */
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
 * supply a fake client instead of syncing with the server.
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

const byId = (left: { id: string }, right: { id: string }) =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center">{children}</main>
  );
}

/**
 * Establishes the workspace session once, above the router.
 *
 * After sign-in, one SyncClient keeps the person's schema, records, links
 * and views in the browser (IndexedDB) in step with their Workspace on the
 * server, and every page reads from that local copy. Nothing below this
 * provider renders until a first copy is ready, which is what lets
 * `useWorkspace` return a non-null value.
 */
export function WorkspaceProvider({
  syncURL,
  children,
}: {
  syncURL: string;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const state = auth.useAuth();
  const user = state.user;
  const [initialSchema, setInitialSchema] = useState<SchemaSpec>();
  const [error, setError] = useState("");

  const sync = useMemo(() => {
    if (!user) return null;
    const clientId = crypto.randomUUID();
    return new SyncClient({
      url: syncURL,
      token: user.token,
      clientId,
      storage: idbStorage(user.id, clientId),
      onUnauthorized: () => auth.expire(),
      checkSession: async () => {
        const response = await fetch("/api/session", {
          headers: { authorization: `Bearer ${user.token}` },
        }).catch(() => undefined);
        return response?.status !== 401;
      },
    });
  }, [syncURL, user]);

  useEffect(() => {
    if (!user || !sync) {
      setInitialSchema(undefined);
      setError("");
      return;
    }
    let active = true;
    apiRequest<{ schema: SchemaSpec }>(user.token, "/api/session")
      .then((result) => {
        if (active) setInitialSchema(result.schema);
      })
      .catch(async (caught) => {
        if (caught instanceof ApiError && caught.status === 401) {
          auth.expire();
          return;
        }
        // Offline: open the copy saved in this browser, if there is one.
        if (!(caught instanceof ApiError)) {
          await Promise.race([
            sync.whenReady(),
            new Promise((resolve) => setTimeout(resolve, 3000)),
          ]);
          const saved = sync.getSnapshot().state.schema?.spec;
          if (saved && active) {
            setInitialSchema(saved);
            return;
          }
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
  }, [user, sync]);

  useEffect(() => {
    return () => {
      sync?.close();
    };
  }, [sync]);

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
  if (!user || !sync)
    return pathname === "/" ? <LandingPage /> : <AuthScreen />;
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
    <SyncedWorkspace sync={sync} user={user} initialSchema={initialSchema}>
      {children}
    </SyncedWorkspace>
  );
}

function SyncedWorkspace({
  sync,
  user,
  initialSchema,
  children,
}: {
  sync: SyncClient;
  user: WorkspaceUser;
  initialSchema: SchemaSpec;
  children: ReactNode;
}) {
  const snapshot = useSyncExternalStore(
    sync.subscribe,
    sync.getSnapshot,
    sync.getSnapshot,
  );
  const { state: synced, ready } = snapshot;
  const schemaRow = synced.schema;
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
      : (schemaRow?.spec ?? initialSchema);

  // Rows in id order, as Zero returned them, so unsorted lists keep the
  // order they always had.
  const dataset = useMemo(
    () =>
      createDataset(
        [...synced.records.values()].sort(byId).map((record) => ({
          id: record.id,
          entity: record.entity,
          data: record.data,
          createdAt: record.createdAt,
        })),
        [...synced.links.values()].sort(byId),
      ),
    [synced.records, synced.links],
  );

  const views = useMemo(
    () => [...synced.views.values()] as unknown as Record<string, unknown>[],
    [synced.views],
  );

  const data = useMemo<WorkspaceData>(
    () => ({
      schema,
      dataset,
      views,
      isLoading: !ready && synced.records.size === 0,
    }),
    [schema, dataset, views, ready, synced.records.size],
  );
  const latest = useRef(data);
  latest.current = data;

  const reportServerError = useCallback((message: string) => {
    setServerError(message);
  }, []);

  const dataClient = useMemo(
    () =>
      createDataClient(
        sync,
        () => latest.current,
        useWorkspaceData,
        reportServerError,
      ),
    [sync, reportServerError],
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
