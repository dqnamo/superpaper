"use client";

import { HistoryPage } from "@/components/history-page";
import { useWorkspace } from "@/components/workspace-provider";

export default function HistoryRoute() {
  const { user } = useWorkspace();
  return <HistoryPage token={user.token} />;
}
