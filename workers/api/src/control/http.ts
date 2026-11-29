import { HttpError } from "@/lib/errors";

export { HttpError };

const NO_STORE = { "cache-control": "no-store" };

export function json(body: unknown, init: ResponseInit = {}) {
  return Response.json(body, {
    ...init,
    headers: { ...NO_STORE, ...init.headers },
  });
}

/** The JSON error shape every /api route used under Next.js. */
export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return json(
      { error: error.message, details: error.details },
      { status: error.status },
    );
  }
  console.error(error);
  return json({ error: "Unexpected server error." }, { status: 500 });
}

/** OAuth endpoints answer with RFC 6749 error bodies. */
export function oauthErrorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    const code = error.message.includes(" ")
      ? "invalid_request"
      : error.message;
    return json(
      {
        error: code,
        error_description: code === error.message ? undefined : error.message,
      },
      { status: error.status },
    );
  }
  console.error(error);
  return json(
    { error: "server_error", error_description: "OAuth request failed." },
    { status: 500 },
  );
}

export function bearerToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new HttpError(401, "Sign in is required.");
  }
  return authorization.slice(7);
}

/** A JSON body, or `{}` when there is none or it isn't JSON. */
export async function readJson(request: Request): Promise<Record<string, any>> {
  const body = await request.json().catch(() => ({}));
  return body && typeof body === "object" ? (body as Record<string, any>) : {};
}
