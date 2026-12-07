import { Outlet } from "react-router";
import { AppShell } from "@/components/app-shell";
import { WorkspaceProvider } from "@/components/workspace-provider";

/** The sync socket, on the same origin as the app (the Worker serves both). */
function syncURL() {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/sync`;
}

/**
 * The signed-in workspace. It stays mounted across navigation, so one sync
 * client serves every page below it.
 */
export function WorkspaceLayout() {
  return (
    <WorkspaceProvider syncURL={syncURL()}>
      <AppShell>
        <Outlet />
      </AppShell>
    </WorkspaceProvider>
  );
}
