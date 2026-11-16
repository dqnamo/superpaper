import "server-only";
import { isSuperpaperApiKey } from "@/lib/api-keys/core";
import { HttpError } from "@/lib/errors";
import { verifyApiKey } from "./api-key-store";
import { type SessionUser, verifySessionToken } from "./auth";

export { HttpError };

function bearerToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new HttpError(401, "Sign in is required.");
  }
  return authorization.slice(7);
}

/** The signed-in person behind a request's `Authorization: Bearer` session. */
export async function requireUser(request: Request): Promise<SessionUser> {
  const user = await verifySessionToken(bearerToken(request));
  if (!user) throw new HttpError(401, "Your session is invalid or expired.");
  return user;
}

/**
 * The owner of a request's data, authenticated by either a browser session or
 * a `pp_` API key. Use this only on schema and record routes, matching what an
 * API key can already do over MCP. Account deletion, API key management and
 * OAuth consent stay on `requireUser`, so a leaked key can't delete the account
 * or mint more keys.
 */
export async function requireDataUser(
  request: Request,
): Promise<{ id: string }> {
  const token = bearerToken(request);
  if (isSuperpaperApiKey(token)) {
    const apiKey = await verifyApiKey(token);
    if (!apiKey) {
      throw new HttpError(401, "This API key is invalid or has been revoked.");
    }
    return { id: apiKey.userId };
  }
  const user = await verifySessionToken(token);
  if (!user) throw new HttpError(401, "Your session is invalid or expired.");
  return { id: user.id };
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json(
      { error: error.message, details: error.details },
      { status: error.status },
    );
  }
  console.error(error);
  const message =
    error instanceof Error ? error.message : "Unexpected server error.";
  return Response.json({ error: message }, { status: 500 });
}
