"use client";

import { init } from "@superlayer/react";

function initializeDataClient(appId: string) {
  return init({ appId, useDateObjects: true });
}

export type DataClient = ReturnType<typeof initializeDataClient>;

const clients = new Map<string, DataClient>();

export function createDataClient(appId: string) {
  const existing = clients.get(appId);
  if (existing) return existing;
  const client = initializeDataClient(appId);
  clients.set(appId, client);
  return client;
}
