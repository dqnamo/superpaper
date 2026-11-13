import "server-only";
import { HttpError } from "@/lib/errors";
import { type SessionUser, verifySessionToken } from "./auth";

export { HttpError };

/** The signed-in person behind a request's `Authorization: Bearer` session. */
export async function requireUser(request: Request): Promise<SessionUser> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new HttpError(401, "Sign in is required.");
  }
  const user = await verifySessionToken(authorization.slice(7));
  if (!user) throw new HttpError(401, "Your session is invalid or expired.");
  return user;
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
