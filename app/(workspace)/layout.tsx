import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SetupScreen } from "@/components/setup-screen";
import { WorkspaceProvider } from "@/components/workspace-provider";
import { isConfigured } from "@/lib/server/env";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  if (!isConfigured()) return <SetupScreen />;
  return (
    <WorkspaceProvider>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
