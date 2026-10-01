"use client";

import { CheckIcon, DatabaseIcon, LockKeyIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { superlayer } from "@/lib/superlayer/client";
import { AuthScreen } from "./auth-screen";
import { Button } from "./ui/button";
import { Spinner } from "./ui/status";

type AuthorizationParams = {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state?: string;
  resource?: string;
};

export function OAuthConsent({ params }: { params: AuthorizationParams }) {
  const auth = superlayer.useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scopes = params.scope?.split(/\s+/).filter(Boolean) ?? [];

  if (auth.isLoading)
    return (
      <main className="grid min-h-screen place-items-center">
        <Spinner />
      </main>
    );
  if (!auth.user) return <AuthScreen />;

  async function decide(approved: boolean) {
    if (!auth.user) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ redirect: string }>(
        auth.user.refresh_token,
        "/api/oauth/authorize",
        { method: "POST", body: JSON.stringify({ ...params, approved }) },
      );
      window.location.assign(result.redirect);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Authorization failed.",
      );
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-grayscale-2 p-5">
      <section className="w-full max-w-lg overflow-hidden rounded-2xl border border-grayscale-4 bg-grayscale-1 shadow-xl">
        <div className="border-b border-grayscale-4 p-6">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-accent-3 text-accent-11">
              <DatabaseIcon size={20} />
            </div>
            <div>
              <h1 className="font-semibold">Connect to Projectpaper</h1>
              <p className="text-sm text-grayscale-10">
                A coding agent is requesting access.
              </p>
            </div>
          </div>
        </div>
        <div className="p-6">
          <p className="text-sm leading-6 text-grayscale-11">
            The client{" "}
            <code className="rounded bg-grayscale-3 px-1.5 py-0.5 font-mono text-xs">
              {params.clientId.slice(0, 12)}…
            </code>{" "}
            will be able to:
          </p>
          <ul className="mt-4 space-y-3">
            {scopes.map((scope) => (
              <li key={scope} className="flex gap-3 text-sm">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent-3 text-accent-11">
                  <CheckIcon size={12} weight="bold" />
                </span>
                <span>
                  <strong className="font-medium">{scope}</strong>
                  <span className="block text-grayscale-9">
                    {scope.startsWith("schema")
                      ? "Inspect or change the database structure."
                      : "Read or change records in your private data app."}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex gap-3 rounded-lg bg-grayscale-3 p-3 text-xs leading-5 text-grayscale-10">
            <LockKeyIcon className="mt-0.5 shrink-0" size={15} />
            <span>
              Your Superlayer password and admin token are never shared. You can
              revoke this connection at any time.
            </span>
          </div>
          {error && <p className="mt-4 text-sm text-red-10">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => decide(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => decide(true)}>
            {busy ? "Connecting…" : "Allow access"}
          </Button>
        </div>
      </section>
    </main>
  );
}
