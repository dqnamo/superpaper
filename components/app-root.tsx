"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { instant } from "@/lib/instant/client";
import { createDataClient, type DataClient } from "@/lib/instant/data-client";
import type { SchemaSpec } from "@/lib/schema/spec";
import { AppShell } from "./app-shell";
import { AuthScreen } from "./auth-screen";
import { Spinner } from "./ui/status";

export type AppRoute = {
  kind: "schema" | "settings" | "entity";
  entity?: string;
};

export async function apiRequest<T>(
  refreshToken: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${refreshToken}`,
      ...init?.headers,
    },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Request failed.");
  return body as T;
}

type WorkspaceSession = {
  schema: SchemaSpec;
  dataClient: DataClient;
};

function routeFromPathname(pathname: string): AppRoute {
  if (pathname === "/schema") return { kind: "schema" };
  if (pathname === "/settings") return { kind: "settings" };
  if (pathname.startsWith("/entities/")) {
    return {
      kind: "entity",
      entity: decodeURIComponent(pathname.slice("/entities/".length)),
    };
  }
  return { kind: "entity" };
}

export function AppRoot({ children }: { children?: ReactNode }) {
  const auth = instant.useAuth();
  const userId = auth.user?.id;
  const controlRefreshToken = auth.user?.refresh_token;
  const pathname = usePathname();
  const [workspace, setWorkspace] = useState<WorkspaceSession>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userId || !controlRefreshToken) {
      setWorkspace(undefined);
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
        if (active) setWorkspace({ schema: result.schema, dataClient });
      } catch (caught) {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load your database.",
          );
      }
    })();
    return () => {
      active = false;
    };
  }, [controlRefreshToken, userId]);

  if (auth.isLoading)
    return (
      <main className="grid min-h-screen place-items-center">
        <Spinner className="size-6" />
      </main>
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
          <h1 className="font-semibold">Projectpaper could not start</h1>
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
  if (!workspace)
    return (
      <main className="grid min-h-screen place-items-center">
        <div className="flex items-center gap-3 text-sm text-grayscale-10">
          <Spinner />
          Preparing your private database…
        </div>
      </main>
    );

  return (
    <>
      <AppShell
        user={auth.user}
        schema={workspace.schema}
        dataClient={workspace.dataClient}
        onSchemaChange={(schema) =>
          setWorkspace((current) =>
            current ? { ...current, schema } : current,
          )
        }
        route={routeFromPathname(pathname)}
      />
      {children}
    </>
  );
}
