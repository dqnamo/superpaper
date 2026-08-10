import { getServerEnv } from "@/lib/server/env";

export async function GET() {
  const origin = getServerEnv().APP_ORIGIN;
  return Response.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [
        "schema:read",
        "schema:write",
        "data:read",
        "data:write",
      ],
    },
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}
