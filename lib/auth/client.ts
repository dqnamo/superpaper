"use client";

import { useEffect, useSyncExternalStore } from "react";
import { dropSyncDatabases } from "@/lib/sync/storage";

/**
 * Browser sign-in state. The session token from /api/auth/verify is kept in
 * localStorage and sent as a bearer token to the API and the sync socket.
 */

const STORAGE_KEY = "superpaper.session";

export type AuthUser = { id: string; email: string; token: string };

type AuthState = {
  isLoading: boolean;
  user: AuthUser | null;
  error: Error | null;
};

let state: AuthState = { isLoading: true, user: null, error: null };
const listeners = new Set<() => void>();
let started = false;

function setState(next: Partial<AuthState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

async function postJson<T>(path: string, body: unknown, token?: string) {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error ?? "Request failed.");
  return json as T;
}

/** Restores a saved session, confirming it with the server once. */
async function restore() {
  const token = localStorage.getItem(STORAGE_KEY);
  if (!token) {
    setState({ isLoading: false, user: null });
    return;
  }
  try {
    const response = await fetch("/api/session", {
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status === 401 || response.status === 404) {
      localStorage.removeItem(STORAGE_KEY);
      setState({ isLoading: false, user: null });
      return;
    }
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Could not sign in.");
    localStorage.setItem(`${STORAGE_KEY}.user`, JSON.stringify(body.user));
    setState({
      isLoading: false,
      user: { id: body.user.id, email: body.user.email, token },
    });
  } catch (error) {
    // Offline: trust the saved session so the local-first workspace opens.
    const cached = localStorage.getItem(`${STORAGE_KEY}.user`);
    if (cached) {
      setState({ isLoading: false, user: { ...JSON.parse(cached), token } });
      return;
    }
    setState({
      isLoading: false,
      error: error instanceof Error ? error : new Error("Could not sign in."),
    });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const serverState: AuthState = { isLoading: true, user: null, error: null };

export const auth = {
  useAuth(): AuthState {
    useEffect(() => {
      if (started) return;
      started = true;
      void restore();
    }, []);
    return useSyncExternalStore(
      subscribe,
      () => state,
      () => serverState,
    );
  },

  async sendMagicCode({ email }: { email: string }) {
    await postJson("/api/auth/code", { email });
  },

  async signInWithMagicCode({ email, code }: { email: string; code: string }) {
    const result = await postJson<{
      token: string;
      user: { id: string; email: string };
    }>("/api/auth/verify", { email, code });
    localStorage.setItem(STORAGE_KEY, result.token);
    localStorage.setItem(`${STORAGE_KEY}.user`, JSON.stringify(result.user));
    setState({
      isLoading: false,
      error: null,
      user: { ...result.user, token: result.token },
    });
  },

  /**
   * Ends the session and removes the synced copy of the workspace from this
   * browser.
   */
  async signOut() {
    const token = state.user?.token ?? localStorage.getItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(`${STORAGE_KEY}.user`);
    setState({ user: null, isLoading: false });
    // Let the workspace unmount and close its sync client first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await dropSyncDatabases().catch(() => undefined);
    if (token) {
      await fetch("/api/session", {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
  },

  /** Forget a session the server no longer accepts. */
  expire() {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(`${STORAGE_KEY}.user`);
    setState({ user: null, isLoading: false });
  },
};
