export function isRefreshReuse(token: {
  rotatedAt?: unknown;
  revokedAt?: unknown;
}): boolean {
  return Boolean(token.rotatedAt || token.revokedAt);
}

export function isAuthorizationCodeInactive(
  code: { consumedAt?: unknown; expiresAt: Date | string | number },
  now = Date.now(),
): boolean {
  return Boolean(code.consumedAt) || new Date(code.expiresAt).getTime() <= now;
}

export function isAccessTokenActive(
  token: {
    revokedAt?: unknown;
    expiresAt: Date | string | number;
    resource: string;
  },
  expectedResource: string,
  now = Date.now(),
): boolean {
  return (
    !token.revokedAt &&
    token.resource === expectedResource &&
    new Date(token.expiresAt).getTime() > now
  );
}

export function requireScope(scopes: readonly string[], required: string) {
  if (!scopes.includes(required))
    throw new Error(`This operation requires the ${required} scope.`);
}
