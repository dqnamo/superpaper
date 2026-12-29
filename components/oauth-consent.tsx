import {
  AppWindowIcon,
  CheckIcon,
  DatabaseIcon,
  DesktopIcon,
  GlobeIcon,
  LockKeyIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { auth } from "@/lib/auth/client";
import type { OAuthScope, RedirectTarget } from "@/lib/oauth/core";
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

/** What the server validated about the request, ready to show to a person. */
export type ConsentRequest = {
  clientName?: string;
  destination: RedirectTarget;
  scopes: OAuthScope[];
};

const SCOPE_DESCRIPTIONS: Record<OAuthScope, string> = {
  "schema:read": "See how your database is structured.",
  "schema:write": "Change your database structure.",
  "data:read": "Read the records in your workspace.",
  "data:write": "Create, change, and delete your records.",
};

const REQUEST_ERRORS: Record<string, string> = {
  invalid_client:
    "This app is not registered with Superpaper. Start connecting again from the app.",
  invalid_redirect_uri:
    "The return address does not match the one this app registered.",
  invalid_scope: "The app asked for permissions Superpaper does not offer.",
  invalid_target: "The app asked for access to a different server.",
};

export function OAuthConsent({
  params,
  request,
}: {
  params: AuthorizationParams;
  request: ConsentRequest;
}) {
  const session = auth.useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The consent screen waits until Superpaper says it has to ask.
  const [asking, setAsking] = useState(false);
  const token = session.user?.token;
  const key = JSON.stringify(params);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setAsking(false);
    apiRequest<{ redirect: string | null }>(
      token,
      "/api/oauth/authorize/resume",
      { method: "POST", body: key },
    )
      .catch(() => ({ redirect: null }))
      .then(({ redirect }) => {
        if (!active) return;
        if (redirect) window.location.replace(redirect);
        else setAsking(true);
      });
    return () => {
      active = false;
    };
  }, [token, key]);

  if (session.isLoading || (session.user && !asking))
    return (
      <main className="grid min-h-screen place-items-center">
        <Spinner />
      </main>
    );
  if (!session.user) return <AuthScreen />;

  async function decide(approved: boolean) {
    if (!session.user) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ redirect: string }>(
        session.user.token,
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
    <ConsentCard
      email={session.user.email}
      request={request}
      busy={busy}
      error={error}
      onDecide={decide}
    />
  );
}

export function ConsentCard({
  email,
  request,
  busy = false,
  error,
  onDecide,
}: {
  email?: string | null;
  request: ConsentRequest;
  busy?: boolean;
  error?: string;
  onDecide: (approved: boolean) => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-grayscale-2 p-5">
      <section className="w-full max-w-lg overflow-hidden rounded-2xl border border-grayscale-4 bg-grayscale-1 shadow-xl">
        <div className="border-b border-grayscale-4 p-6">
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-3 text-accent-11">
              <DatabaseIcon size={20} />
            </div>
            <div className="min-w-0">
              <h1 className="font-semibold">Connect to Superpaper</h1>
              <p className="truncate text-sm text-grayscale-10">
                {email
                  ? `Signed in as ${email}`
                  : "A coding agent is requesting access."}
              </p>
            </div>
          </div>
        </div>
        <div className="p-6">
          <p className="text-sm leading-6 text-grayscale-11">
            {request.clientName ? (
              <>
                <strong className="break-words font-medium text-grayscale-12">
                  {request.clientName}
                </strong>{" "}
                wants to:
              </>
            ) : (
              "An app that did not give its name wants to:"
            )}
          </p>
          <ul className="mt-4 space-y-3">
            {request.scopes.map((scope) => (
              <li key={scope} className="flex gap-3 text-sm">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent-3 text-accent-11">
                  <CheckIcon size={12} weight="bold" />
                </span>
                <span>
                  <strong className="font-mono text-xs font-medium">
                    {scope}
                  </strong>
                  <span className="block text-grayscale-9">
                    {SCOPE_DESCRIPTIONS[scope]}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <Destination target={request.destination} />
          <div className="mt-4 flex gap-3 rounded-lg bg-grayscale-3 p-3 text-xs leading-5 text-grayscale-10">
            <LockKeyIcon className="mt-0.5 shrink-0" size={15} />
            <span>
              Your sign-in is never shared with the app. You can disconnect it
              at any time in Settings.
            </span>
          </div>
          {error && <p className="mt-4 text-sm text-red-10">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-grayscale-4 p-4">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => onDecide(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => onDecide(true)}>
            {busy ? "Connecting…" : "Allow access"}
          </Button>
        </div>
      </section>
    </main>
  );
}

/**
 * The return address is the one detail an app cannot fake: names are chosen
 * by whoever registers the client, but the code only ever goes here.
 */
function Destination({ target }: { target: RedirectTarget }) {
  if (target.kind === "web") {
    return (
      <div className="mt-6 rounded-lg border border-accent-7 bg-accent-3 p-4">
        <p className="flex items-center gap-2 text-xs font-medium text-accent-11">
          <GlobeIcon size={15} />
          Allowing access sends you to
        </p>
        <p className="mt-1.5 break-all font-mono text-base font-semibold text-grayscale-12">
          {target.host}
        </p>
        <p className="mt-2 text-xs leading-5 text-grayscale-11">
          Only continue if you started connecting from {target.host}. Apps
          choose their own names, so this address is what to check.
        </p>
      </div>
    );
  }
  const local =
    target.kind === "loopback"
      ? {
          Icon: DesktopIcon,
          label: "Allowing access returns you to an app on this computer",
          value: target.host,
        }
      : {
          Icon: AppWindowIcon,
          label: "Allowing access opens an app on this device",
          value: `${target.scheme}://`,
        };
  return (
    <div className="mt-6 rounded-lg border border-grayscale-4 bg-grayscale-2 p-4">
      <p className="flex items-center gap-2 text-xs font-medium text-grayscale-10">
        <local.Icon size={15} />
        {local.label}
      </p>
      <p className="mt-1.5 break-all font-mono text-base font-semibold text-grayscale-12">
        {local.value}
      </p>
    </div>
  );
}

export function OAuthRequestError({ code }: { code?: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-grayscale-2 p-5">
      <section className="w-full max-w-lg rounded-2xl border border-grayscale-4 bg-grayscale-1 p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-red-3 text-red-10">
            <WarningCircleIcon size={20} />
          </div>
          <h1 className="font-semibold">
            This connection request can’t be used
          </h1>
        </div>
        <p className="mt-4 text-sm leading-6 text-grayscale-11">
          {(code && REQUEST_ERRORS[code]) ??
            "The app sent an incomplete request. Start connecting again from the app."}
        </p>
        {code && (
          <p className="mt-3 font-mono text-xs text-grayscale-9">{code}</p>
        )}
      </section>
    </main>
  );
}
