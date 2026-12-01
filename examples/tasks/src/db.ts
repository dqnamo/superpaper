import { init } from "@dqnamo/superpaper-react";

/** One connection to the person's Superpaper workspace, for the whole app. */
export const db = init({
  appName: "Tasks example",
  origin: import.meta.env.VITE_SUPERPAPER_ORIGIN,
  syncUrl: import.meta.env.VITE_SUPERPAPER_SYNC_URL,
  scopes: ["schema:read", "data:read", "data:write"],
});
