import "server-only";
import { HttpError } from "./control";

export function oauthError(error: unknown): Response {
  if (error instanceof HttpError) {
    const code = error.message.includes(" ")
      ? "invalid_request"
      : error.message;
    return Response.json(
      {
        error: code,
        error_description: code === error.message ? undefined : error.message,
      },
      { status: error.status, headers: { "cache-control": "no-store" } },
    );
  }
  const message =
    error instanceof Error ? error.message : "OAuth request failed.";
  return Response.json(
    { error: "server_error", error_description: message },
    { status: 500, headers: { "cache-control": "no-store" } },
  );
}
