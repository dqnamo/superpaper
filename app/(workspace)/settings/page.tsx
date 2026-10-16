"use client";

import { SettingsPage } from "@/components/settings-page";
import { useWorkspace } from "@/components/workspace-provider";
import { superlayer } from "@/lib/superlayer/client";

export default function SettingsRoute() {
  const { user, dataClient } = useWorkspace();
  return (
    <SettingsPage
      user={user}
      onAccountDeleted={async () => {
        // Signing out of the data app clears its cached records from this
        // browser; signing out of the control app returns to the sign-in page.
        await dataClient.auth.signOut().catch(() => {});
        await superlayer.auth.signOut();
      }}
    />
  );
}
