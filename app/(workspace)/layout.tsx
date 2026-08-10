import type { ReactNode } from "react";
import { AppRoot } from "@/components/app-root";
import { SetupScreen } from "@/components/setup-screen";
import { isConfigured } from "@/lib/server/env";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  if (!isConfigured()) return <SetupScreen />;
  return <AppRoot>{children}</AppRoot>;
}
