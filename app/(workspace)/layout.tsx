import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SetupScreen } from "@/components/setup-screen";
import { WorkspaceProvider } from "@/components/workspace-provider";
import { getServerEnv, isConfigured } from "@/lib/server/env";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Read configuration per request, not at build time, so one build can be
  // pointed at any zero-cache.
  await connection();
  if (!isConfigured()) return <SetupScreen />;
  return (
    <WorkspaceProvider cacheURL={getServerEnv().NEXT_PUBLIC_ZERO_CACHE_URL}>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
