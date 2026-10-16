import { OAuthConsent, OAuthRequestError } from "@/components/oauth-consent";
import { SetupScreen } from "@/components/setup-screen";
import { describeRedirectTarget } from "@/lib/oauth/core";
import { HttpError } from "@/lib/server/control";
import { isConfigured } from "@/lib/server/env";
import { describeAuthorizationRequest } from "@/lib/server/oauth-store";

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isConfigured()) return <SetupScreen />;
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
  let request: Awaited<ReturnType<typeof describeAuthorizationRequest>>;
  try {
    request = await describeAuthorizationRequest(params);
  } catch (error) {
    if (error instanceof HttpError)
      return <OAuthRequestError code={error.message} />;
    throw error;
  }

  return (
    <OAuthConsent
      params={params}
      request={{
        clientName: request.client.clientName,
        destination: describeRedirectTarget(request.redirectUri),
        scopes: request.scopes,
      }}
    />
  );
}
