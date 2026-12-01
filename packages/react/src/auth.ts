/**
 * "Sign in with Superpaper": OAuth 2.1 with PKCE, run entirely in the
 * browser. The app sends the person to Superpaper's consent screen, gets a
 * code back on its redirect URI, and swaps it for a short-lived access
 * token (for the sync socket) and a refresh token. Tokens live in
 * localStorage under the app's own origin.
 */

export type Scope = "schema:read" | "schema:write" | "data:read" | "data:write";

export type AuthUser = {
  /**
   * A stable id for this person in this app. It is not their Superpaper
   * account id: each app (OAuth client) sees a different one.
   */
  id: string;
};

export type AuthState =
  | { status: "loading"; user: null; error?: undefined }
  | { status: "signed-out"; user: null; error?: Error }
  | { status: "signed-in"; user: AuthUser; error?: undefined };

type Session = {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  userId: string;
  scopes: Scope[];
};

type Pending = {
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  user_id: string;
};

export type AuthConfig = {
  origin: string;
  clientId?: string;
  appName?: string;
  redirectUri?: string;
  scopes: Scope[];
  /** Leaves the page for the consent screen; replaced in tests. */
  navigate?: (url: string) => void;
};

/** Refresh this long before the access token expires. */
const EXPIRY_MARGIN_MS = 60_000;

/** The server said the grant is no good: the person has to sign in again. */
class GrantError extends Error {}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomString(bytes: number) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function challengeFor(verifier: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64url(new Uint8Array(digest));
}

function readJson<T>(storage: Storage, key: string): T | undefined {
  try {
    const value = storage.getItem(key);
    return value ? (JSON.parse(value) as T) : undefined;
  } catch {
    return undefined;
  }
}

export class Auth {
  private state: AuthState = { status: "loading", user: null };
  private readonly listeners = new Set<() => void>();
  private readonly keys: {
    session: string;
    clients: string;
    pending: string;
  };
  private refreshing?: Promise<string | null>;
  readonly ready: Promise<void>;

  constructor(private readonly config: AuthConfig) {
    const prefix = `superpaper:${config.origin}`;
    this.keys = {
      session: `${prefix}:session`,
      clients: `${prefix}:clients`,
      pending: `${prefix}:pending`,
    };
    if (typeof window === "undefined") {
      this.ready = new Promise(() => {});
      return;
    }
    // Another tab signed in, refreshed, or signed out.
    window.addEventListener("storage", (event) => {
      if (event.key !== this.keys.session) return;
      this.restore();
    });
    this.ready = this.handleRedirect()
      .catch((error: unknown) => {
        this.set({
          status: "signed-out",
          user: null,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      })
      .then(() => {
        if (this.state.status === "loading") this.restore();
      });
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  getState = (): AuthState => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: AuthState) {
    const previous = this.state;
    if (
      previous.status === next.status &&
      previous.user?.id === next.user?.id &&
      previous.error === next.error
    ) {
      return;
    }
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  private session(): Session | undefined {
    return readJson<Session>(localStorage, this.keys.session);
  }

  private restore() {
    const session = this.session();
    this.set(
      session
        ? { status: "signed-in", user: { id: session.userId } }
        : { status: "signed-out", user: null },
    );
  }

  private save(tokens: TokenResponse): Session {
    const session: Session = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      userId: tokens.user_id,
      scopes: tokens.scope.split(" ") as Scope[],
    };
    localStorage.setItem(this.keys.session, JSON.stringify(session));
    return session;
  }

  /** Forgets the session in this browser (every tab). */
  clear() {
    localStorage.removeItem(this.keys.session);
    this.set({ status: "signed-out", user: null });
  }

  // -------------------------------------------------------------------------
  // Signing in
  // -------------------------------------------------------------------------

  private redirectUri() {
    return this.config.redirectUri ?? `${location.origin}${location.pathname}`;
  }

  /** The app's OAuth client id, registering it on first use if needed. */
  private async clientId(redirectUri: string): Promise<string> {
    if (this.config.clientId) return this.config.clientId;
    const clients =
      readJson<Record<string, string>>(localStorage, this.keys.clients) ?? {};
    if (clients[redirectUri]) return clients[redirectUri];
    const response = await fetch(`${this.config.origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: this.config.appName ?? location.host,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.client_id !== "string") {
      throw new Error(
        body.error_description ?? body.error ?? "Could not register the app.",
      );
    }
    clients[redirectUri] = body.client_id;
    localStorage.setItem(this.keys.clients, JSON.stringify(clients));
    return body.client_id;
  }

  /** Sends the person to Superpaper to approve this app. */
  async signIn(): Promise<void> {
    const redirectUri = this.redirectUri();
    const clientId = await this.clientId(redirectUri);
    const verifier = randomString(64);
    const pending: Pending = {
      state: randomString(16),
      verifier,
      clientId,
      redirectUri,
    };
    sessionStorage.setItem(this.keys.pending, JSON.stringify(pending));
    const url = new URL(`${this.config.origin}/oauth/authorize`);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: await challengeFor(verifier),
      code_challenge_method: "S256",
      scope: this.config.scopes.join(" "),
      state: pending.state,
      resource: `${this.config.origin}/sync`,
    }).toString();
    (this.config.navigate ?? ((to) => location.assign(to)))(url.toString());
  }

  /** Finishes a sign-in if this page load is the redirect back from it. */
  private async handleRedirect() {
    const url = new URL(location.href);
    const state = url.searchParams.get("state");
    const pending = readJson<Pending>(sessionStorage, this.keys.pending);
    if (!state || !pending || state !== pending.state) return;
    const code = url.searchParams.get("code");
    const denied = url.searchParams.get("error");
    sessionStorage.removeItem(this.keys.pending);
    for (const name of ["code", "state", "error", "error_description", "iss"]) {
      url.searchParams.delete(name);
    }
    history.replaceState(history.state, "", url.toString());
    if (denied || !code) {
      throw new Error(
        denied === "access_denied"
          ? "Sign-in was cancelled."
          : `Sign-in failed (${denied ?? "no code"}).`,
      );
    }
    const tokens = await this.token({
      grant_type: "authorization_code",
      client_id: pending.clientId,
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier,
      resource: `${this.config.origin}/sync`,
    });
    // Keep the client id for refreshes, even when it was registered here.
    const session = this.save(tokens);
    localStorage.setItem(
      `${this.keys.session}:client`,
      JSON.stringify(pending.clientId),
    );
    this.set({ status: "signed-in", user: { id: session.userId } });
  }

  private async token(fields: Record<string, string>): Promise<TokenResponse> {
    const response = await fetch(`${this.config.origin}/oauth/token`, {
      method: "POST",
      body: new URLSearchParams(fields),
    });
    const body = await response.json().catch(() => ({}));
    if (response.status === 400 || response.status === 401) {
      throw new GrantError(body.error_description ?? body.error);
    }
    if (!response.ok) {
      throw new Error(body.error_description ?? "Could not reach Superpaper.");
    }
    return body as TokenResponse;
  }

  // -------------------------------------------------------------------------
  // Tokens
  // -------------------------------------------------------------------------

  /**
   * An access token for the sync socket, refreshed when it is about to
   * expire or `refresh` says the server refused it. Null when signed out;
   * throws when Superpaper can't be reached (the caller retries).
   */
  async getToken({ refresh = false } = {}): Promise<string | null> {
    const session = this.session();
    if (!session) return null;
    if (!refresh && session.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
      return session.accessToken;
    }
    this.refreshing ??= this.refresh(session.accessToken).finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /**
   * Refresh tokens are single-use, and using one twice signs the person out
   * everywhere, so tabs take turns: whoever holds the lock refreshes, and
   * the rest pick up what it saved.
   */
  private async refresh(stale: string): Promise<string | null> {
    const run = async () => {
      const session = this.session();
      if (!session) return null;
      if (
        session.accessToken !== stale &&
        session.expiresAt - EXPIRY_MARGIN_MS > Date.now()
      ) {
        return session.accessToken;
      }
      const clientId =
        this.config.clientId ??
        readJson<string>(localStorage, `${this.keys.session}:client`);
      if (!clientId) {
        this.clear();
        return null;
      }
      try {
        const tokens = await this.token({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: session.refreshToken,
          resource: `${this.config.origin}/sync`,
        });
        return this.save(tokens).accessToken;
      } catch (error) {
        if (error instanceof GrantError) {
          this.clear();
          return null;
        }
        throw error;
      }
    };
    const locks = globalThis.navigator?.locks;
    if (!locks) return run();
    return locks.request(`${this.keys.session}:refresh`, run);
  }

  /** Revokes this browser's tokens and forgets them. */
  async signOut(): Promise<void> {
    const session = this.session();
    this.clear();
    if (!session) return;
    await fetch(`${this.config.origin}/oauth/revoke`, {
      method: "POST",
      body: new URLSearchParams({ token: session.refreshToken }),
    }).catch(() => undefined);
  }
}
