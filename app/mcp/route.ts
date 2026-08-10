import {
  type AuthInfo,
  createMcpHandler,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { getServerEnv } from "@/lib/server/env";
import { createProjectpaperMcpServer } from "@/lib/server/mcp-server";
import { verifyMcpAccessToken } from "@/lib/server/oauth-store";

const handler = createMcpHandler(
  (context) => createProjectpaperMcpServer(context.authInfo),
  { legacy: "stateless", responseMode: "auto" },
);

async function serve(request: Request) {
  const origin = getServerEnv().APP_ORIGIN;
  const expected = new URL(origin);
  const host = request.headers.get("host");
  const requestOrigin = request.headers.get("origin");
  if (
    host !== expected.host ||
    (requestOrigin && requestOrigin !== expected.origin)
  ) {
    return Response.json(
      {
        error: "invalid_request",
        error_description: "Invalid Host or Origin header.",
      },
      { status: 403 },
    );
  }

  const authenticate = requireBearerAuth({
    verifier: { verifyAccessToken: verifyMcpAccessToken },
    resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/mcp`,
  });
  const auth: AuthInfo | Response = await authenticate(request);
  if (auth instanceof Response) return auth;
  return handler.fetch(request, { authInfo: auth });
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
