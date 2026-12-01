import { useMemo, useSyncExternalStore } from "react";
import type { AuthState } from "./auth";
import {
  type Query,
  type QueryData,
  type QueryResult,
  Superpaper,
  type SuperpaperConfig,
} from "./client";

/**
 * `@dqnamo/superpaper-react`: build apps on a person's Superpaper workspace.
 *
 *   const db = init({ appName: "My app" });
 *   const { user } = db.useAuth();
 *   const { data } = db.useQuery({ notes: {} });
 *   db.transact(db.tx.notes[db.id()].update({ title: "Hi" }));
 */

export class SuperpaperReact extends Superpaper {
  /** Who is signed in, and `signIn`/`signOut`. Re-renders when that changes. */
  useAuth = (): AuthState & {
    signIn: () => Promise<void>;
    signOut: () => Promise<void>;
  } => {
    const state = useSyncExternalStore(
      this.auth.subscribe,
      this.auth.getState,
      loadingAuth,
    );
    return useMemo(
      () => ({
        ...state,
        signIn: () => this.signIn(),
        signOut: () => this.signOut(),
      }),
      [state],
    );
  };

  /**
   * A live SuperQL query over the local copy. Re-renders when its result
   * changes, whether from this tab, another tab, or another device. Pass
   * null to skip.
   */
  useQuery = <T = QueryData>(query: Query | null): QueryResult<T> => {
    const key = query ? JSON.stringify(query) : "";
    // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the serialized query
    const store = useMemo(() => this.watchQuery<T>(query), [key]);
    return useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
      loadingQuery as () => QueryResult<T>,
    );
  };

  /** "connecting", "online" or "offline". */
  useStatus = () =>
    useSyncExternalStore(
      this.subscribe,
      () => this.getSnapshot().status,
      () => "connecting" as const,
    );

  /** The workspace's schema (entities, fields and links), once loaded. */
  useSchema = () =>
    useSyncExternalStore(
      this.subscribe,
      () => this.getSnapshot().schema,
      () => undefined,
    );
}

const LOADING_AUTH: AuthState = { status: "loading", user: null };
const loadingAuth = () => LOADING_AUTH;
const LOADING_QUERY: QueryResult<unknown> = {
  data: undefined,
  isLoading: true,
  error: undefined,
};
const loadingQuery = () => LOADING_QUERY;

/** Connects to Superpaper. Call it once, at module scope. */
export function init(config: SuperpaperConfig = {}): SuperpaperReact {
  return new SuperpaperReact(config);
}

export type { TxChunk } from "@/lib/data/tx";
export type { SchemaSpec } from "@/lib/schema/spec";
export type { AuthState, AuthUser, Scope } from "./auth";
export type {
  Query,
  QueryData,
  QueryResult,
  Snapshot,
  SuperpaperConfig,
} from "./client";
export { Superpaper } from "./client";
