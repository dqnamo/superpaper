/**
 * Call a Projectpaper API route with the caller's control-app refresh token.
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
  if (!response.ok) throw new Error(body.error ?? "Request failed.");
  return body as T;
}
