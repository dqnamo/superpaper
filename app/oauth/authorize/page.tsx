import { OAuthConsent } from "@/components/oauth-consent";
import { SetupScreen } from "@/components/setup-screen";
import { isConfigured } from "@/lib/server/env";

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isConfigured()) return <SetupScreen />;
  const query = await searchParams;
  const value = (name: string) =>
    typeof query[name] === "string" ? (query[name] as string) : "";
  return (
    <OAuthConsent
      params={{
        clientId: value("client_id"),
        redirectUri: value("redirect_uri"),
        responseType: value("response_type"),
        codeChallenge: value("code_challenge"),
        codeChallengeMethod: value("code_challenge_method"),
        scope: value("scope"),
        state: value("state") || undefined,
        resource: value("resource") || undefined,
      }}
    />
  );
}
