"use client";

import { SettingsPage } from "@/components/settings-page";
import { useWorkspace } from "@/components/workspace-provider";
import { auth } from "@/lib/auth/client";

export default function SettingsRoute() {
  const { user } = useWorkspace();
  return (
    <SettingsPage
      user={user}
      onAccountDeleted={async () => {
        // Clears the synced copy from this browser and returns to sign-in.
        await auth.signOut();
      }}
    />
  );
}
