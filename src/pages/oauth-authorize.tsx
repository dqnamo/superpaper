import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { OAuthConsent, OAuthRequestError } from "@/components/oauth-consent";
import { Spinner } from "@/components/ui/status";
import type { OAuthScope, RedirectTarget } from "@/lib/oauth/core";

type Described =
  | {
      request: {
        clientName?: string;
        destination: RedirectTarget;
        scopes: OAuthScope[];
      };
    }
  | { error: string };

const FORWARDED = [
  "client_id",
  "redirect_uri",
  "response_type",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "resource",
];

export function OAuthAuthorizePage() {
  const [query] = useSearchParams();
  const [described, setDescribed] = useState<Described>();
  const value = (name: string) => query.get(name) ?? "";
  const params = {
    clientId: value("client_id"),
    redirectUri: value("redirect_uri"),
    responseType: value("response_type"),
    codeChallenge: value("code_challenge"),
    codeChallengeMethod: value("code_challenge_method"),
    scope: value("scope"),
    state: value("state") || undefined,
    resource: value("resource") || undefined,
  };

  // Validate before asking for consent, so the screen can say who is asking
  // and where the code will go. An invalid client or redirect is never
  // redirected to: the person sees an error here instead.
  const search = new URLSearchParams();
  for (const name of FORWARDED) {
    if (query.get(name)) search.set(name, query.get(name) as string);
  }
  const key = search.toString();
  useEffect(() => {
    let active = true;
    fetch(`/api/oauth/authorize?${key}`, { cache: "no-store" })
      .then((response) => response.json() as Promise<Described>)
      .catch(() => ({ error: "server_error" }))
      .then((body) => {
        if (active) setDescribed(body);
      });
    return () => {
      active = false;
    };
  }, [key]);

  if (!described) {
    return (
      <main className="grid min-h-screen place-items-center">
        <Spinner className="size-5" />
      </main>
    );
  }
  if ("error" in described) return <OAuthRequestError code={described.error} />;
  return <OAuthConsent params={params} request={described.request} />;
}
