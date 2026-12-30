import { createBrowserRouter, Navigate, type RouteObject } from "react-router";
import { Spinner } from "@/components/ui/status";
import { NotFound } from "./pages/not-found";
import { OAuthAuthorizePage } from "./pages/oauth-authorize";
import { WorkspaceLayout } from "./pages/workspace-layout";

/**
 * Loads a page's code when it is first visited. A tab opened before a
 * deploy asks for files the deploy replaced; it reloads once to get the new
 * ones rather than showing an error.
 */
function page(load: () => Promise<{ default: React.ComponentType }>) {
  return async () => {
    try {
      const Component = (await load()).default;
      sessionStorage.removeItem(RELOADED);
      return { Component };
    } catch (error) {
      if (!sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, "1");
        window.location.reload();
        return new Promise<never>(() => {});
      }
      throw error;
    }
  };
}

const RELOADED = "superpaper.reloaded-for-deploy";

/**
 * Every page of the web app. The superpaper-api Worker serves this app's
 * files and answers /api, /mcp, /oauth/{register,token,revoke},
 * /.well-known, /sync and /admin itself; any other path gets index.html and
 * is routed here.
 */
const pages: RouteObject[] = [
  {
    // The signed-in workspace: one sync client above every page.
    element: <WorkspaceLayout />,
    children: [
      { index: true, lazy: page(() => import("./pages/home")) },
      { path: "entities/:entity", lazy: page(() => import("./pages/entity")) },
      { path: "schema", lazy: page(() => import("./pages/schema")) },
      { path: "settings", lazy: page(() => import("./pages/settings")) },
      { path: "history", lazy: page(() => import("./pages/history")) },
      // Signed out, the layout shows the sign-in screen here; signed in,
      // this opens the workspace.
      { path: "sign-in", element: <Navigate to="/" replace /> },
    ],
  },
  { path: "oauth/authorize", element: <OAuthAuthorizePage /> },
  // The landing page is the root: signed out, it is the pitch (with the
  // Deploy to Cloudflare button); signed in, the workspace.
  { path: "landing", element: <Navigate to="/" replace /> },
  // Public pages, the same signed in or out.
  { path: "how-it-works", lazy: page(() => import("./pages/how-it-works")) },
  { path: "use-cases", lazy: page(() => import("./pages/use-cases")) },
  { path: "pricing", lazy: page(() => import("./pages/pricing")) },
  // The Playwright harness, only in builds made for e2e tests.
  ...(import.meta.env.DEV || import.meta.env.VITE_E2E === "1"
    ? [{ path: "e2e-test", lazy: page(() => import("./pages/e2e-test")) }]
    : []),
  { path: "*", element: <NotFound /> },
];

/** Shown while the first page's code loads. */
function Loading() {
  return (
    <main className="grid min-h-screen place-items-center">
      <Spinner className="size-5" />
    </main>
  );
}

export const router = createBrowserRouter([
  { HydrateFallback: Loading, children: pages },
]);
