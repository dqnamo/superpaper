import { OAuthConsent, OAuthRequestError } from "@/components/oauth-consent";
import { SetupScreen } from "@/components/setup-screen";
import { apiOrigin } from "@/lib/app-env";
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

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const origin = apiOrigin();
  if (!origin) return <SetupScreen />;
  const query = await searchParams;
  const value = (name: string) =>
    typeof query[name] === "string" ? (query[name] as string) : "";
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
  for (const name of [
    "client_id",
    "redirect_uri",
    "response_type",
    "code_challenge",
    "code_challenge_method",
    "scope",
    "resource",
  ]) {
    if (value(name)) search.set(name, value(name));
  }
  const response = await fetch(`${origin}/api/oauth/authorize?${search}`, {
    cache: "no-store",
  });
  const described = (await response.json()) as Described;
  if ("error" in described) return <OAuthRequestError code={described.error} />;

  return <OAuthConsent params={params} request={described.request} />;
}
