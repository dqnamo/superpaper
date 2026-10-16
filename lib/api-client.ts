/** A failed API call, with the HTTP status so callers can tell causes apart. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/**
 * Call a Superpaper API route with the caller's control-app refresh token.
 *
 * The control app authenticates the person; every route re-verifies the token
 * server side before touching a tenant.
 */
export async function apiRequest<T>(
  refreshToken: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${refreshToken}`,
      ...init?.headers,
    },
  });
  const body = await response.json();
  if (!response.ok)
    throw new ApiError(body.error ?? "Request failed.", response.status);
  return body as T;
}
