import { getServerEnv } from "@/lib/server/env";

export async function GET() {
  const origin = getServerEnv().APP_ORIGIN;
  return Response.json(
    {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: [
        "schema:read",
        "schema:write",
        "data:read",
        "data:write",
      ],
      bearer_methods_supported: ["header"],
    },
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}
