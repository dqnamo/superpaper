import "server-only";
import { init, type User } from "@superlayer/admin";
import schema from "@/superlayer.schema";
import { getServerEnv } from "./env";

export function controlDb() {
  const env = getServerEnv();
  return init({
    appId: env.NEXT_PUBLIC_SUPERLAYER_APP_ID,
    adminToken: env.SUPERLAYER_APP_ADMIN_TOKEN,
    schema,
    useDateObjects: true,
  });
}

export async function requireSuperlayerUser(request: Request): Promise<User> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new HttpError(401, "Sign in is required.");
  }
  try {
    return await controlDb().auth.verifyToken(authorization.slice(7));
  } catch {
    throw new HttpError(401, "Your session is invalid or expired.");
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json(
      { error: error.message, details: error.details },
      { status: error.status },
    );
  }
  const message =
    error instanceof Error ? error.message : "Unexpected server error.";
  return Response.json({ error: message }, { status: 500 });
}
