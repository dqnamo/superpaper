import { oauthError } from "@/lib/server/oauth-http";
import { registerOAuthClient } from "@/lib/server/oauth-store";

export async function POST(request: Request) {
  try {
    return Response.json(await registerOAuthClient(await request.json()), {
      status: 201,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return oauthError(error);
  }
}
