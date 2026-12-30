import {
  AppWindowIcon,
  CheckIcon,
  DesktopIcon,
  GlobeIcon,
  LockKeyIcon,
} from "@phosphor-icons/react";
import { ArrowRightIcon } from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { auth } from "@/lib/auth/client";
import type { OAuthScope, RedirectTarget } from "@/lib/oauth/core";
import { AuthScreen } from "./auth-screen";
import { Logo } from "./logo";
import { Button } from "./ui/button";
import { ErrorNote } from "./ui/page";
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

  if (session.isLoading)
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
    <main className="grid min-h-dvh place-items-center p-5">
      <section className="w-full max-w-md">
        <Logo className="mb-10 text-base" markClassName="h-6" />
        <h1 className="text-xl font-medium leading-snug tracking-[-0.01em]">
          Connect to Superpaper
        </h1>
        <p className="mt-1.5 truncate text-sm text-grayscale-11">
          {email
            ? `Signed in as ${email}`
            : "A coding agent is requesting access."}
        </p>
        <div className="mt-6 border-t pt-6">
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
                  <span className="block text-grayscale-10">
                    {SCOPE_DESCRIPTIONS[scope]}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <Destination target={request.destination} />
          <div className="mt-4 flex gap-2.5 text-xs leading-5 text-grayscale-10">
            <LockKeyIcon className="mt-0.5 shrink-0" size={15} />
            <span>
              Your sign-in is never shared with the app. You can revoke this
              connection at any time.
            </span>
          </div>
          {error && <ErrorNote className="mt-4">{error}</ErrorNote>}
        </div>
        <div className="mt-8 flex gap-2">
          <Button
            className="h-10 flex-1 justify-between px-4"
            disabled={busy}
            onClick={() => onDecide(true)}
          >
            {busy ? "Connecting…" : "Allow access"}
            <PikaIcon icon={ArrowRightIcon} size={16} />
          </Button>
          <Button
            variant="quiet"
            className="h-10 px-4"
            disabled={busy}
            onClick={() => onDecide(false)}
          >
            Cancel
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
      <div className="mt-6 rounded-xl bg-accent-2 p-4">
        <p className="flex items-center gap-2 text-xs font-medium text-accent-11">
          <GlobeIcon size={15} />
          Allowing access sends you to
        </p>
        <p className="mt-1.5 break-all font-mono text-base font-medium text-grayscale-12">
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
    <div className="mt-6 rounded-xl bg-grayscale-2 p-4">
      <p className="flex items-center gap-2 text-xs font-medium text-grayscale-10">
        <local.Icon size={15} />
        {local.label}
      </p>
      <p className="mt-1.5 break-all font-mono text-base font-medium text-grayscale-12">
        {local.value}
      </p>
    </div>
  );
}

export function OAuthRequestError({ code }: { code?: string }) {
  return (
    <main className="grid min-h-dvh place-items-center p-5">
      <section className="w-full max-w-md">
        <Logo className="mb-10 text-base" markClassName="h-6" />
        <h1 className="text-xl font-medium leading-snug tracking-[-0.01em] text-balance">
          This connection request can’t be used
        </h1>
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
