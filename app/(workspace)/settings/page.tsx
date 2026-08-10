"use client";

import { SettingsPage } from "@/components/settings-page";
import { useWorkspace } from "@/components/workspace-provider";

export default function SettingsRoute() {
  const { user } = useWorkspace();
  return <SettingsPage user={user} />;
}
