import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SetupScreen } from "@/components/setup-screen";
import { WorkspaceProvider } from "@/components/workspace-provider";
import { isConfigured, syncURL } from "@/lib/app-env";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Read configuration per request, not at build time, so one build can be
  // pointed at any backend.
  await connection();
  if (!isConfigured()) return <SetupScreen />;
  return (
    <WorkspaceProvider syncURL={syncURL()}>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
