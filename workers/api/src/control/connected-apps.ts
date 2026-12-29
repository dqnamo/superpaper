import { HttpError } from "@/lib/errors";
import {
  describeRedirectTarget,
  isRememberableRedirect,
  OAUTH_SCOPES,
  type OAuthScope,
  type RedirectTarget,
} from "@/lib/oauth/core";

/**
 * The apps a person has allowed into their workspace over OAuth. One is
 * listed while it can still get in: it holds a working refresh token, or its
 * approval is remembered and its next sign-in won't ask.
 */

export type ConnectedApp = {
  clientId: string;
  name?: string;
  destination?: RedirectTarget;
  scopes: OAuthScope[];
  connectedAt: string;
  /** When it last got a token, which an app in use does about hourly. */
  lastUsedAt?: string;
};

export async function listConnectedApps(
  env: Env,
  userId: string,
): Promise<ConnectedApp[]> {
  const [grants, tokens] = await env.DB.batch<Record<string, any>>([
    env.DB.prepare(
      `select g.client_id, g.scopes, g.redirect_uri, g.created_at,
         c.client_name, c.redirect_uris
       from oauth_grants g left join oauth_clients c on c.client_id = g.client_id
       where g.user_id = ? and g.revoked_at is null
       order by g.created_at`,
    ).bind(userId),
    env.DB.prepare(
      `select client_id, max(created_at) as last_used_at,
         max(revoked_at is null and rotated_at is null and expires_at > ?) as live
       from oauth_refresh_tokens where user_id = ? group by client_id`,
    ).bind(Date.now(), userId),
  ]);
  const usage = new Map(tokens.results.map((row) => [row.client_id, row]));
  type Listed = ConnectedApp & { allowed: boolean };
  const apps = new Map<string, Listed>();
  for (const grant of grants.results) {
    const used = usage.get(grant.client_id);
    const app: Listed = apps.get(grant.client_id) ?? {
      clientId: grant.client_id,
      name: grant.client_name ?? undefined,
      scopes: [],
      connectedAt: new Date(grant.created_at).toISOString(),
      lastUsedAt: used && new Date(used.last_used_at).toISOString(),
      allowed: Boolean(used?.live),
    };
    const redirectUri =
      grant.redirect_uri ?? JSON.parse(grant.redirect_uris ?? "[]")[0];
    if (redirectUri) app.destination = describeRedirectTarget(redirectUri);
    const granted = JSON.parse(grant.scopes) as OAuthScope[];
    app.scopes = OAUTH_SCOPES.filter(
      (scope) => app.scopes.includes(scope) || granted.includes(scope),
    );
    app.allowed ||=
      grant.redirect_uri !== null && isRememberableRedirect(grant.redirect_uri);
    apps.set(app.clientId, app);
  }
  return [...apps.values()]
    .filter((app) => app.allowed)
    .map(({ allowed: _, ...app }) => app)
    .sort((a, b) =>
      (b.lastUsedAt ?? b.connectedAt).localeCompare(
        a.lastUsedAt ?? a.connectedAt,
      ),
    );
}

/** Forgets the approval and ends every session the app has, everywhere. */
export async function disconnectApp(
  env: Env,
  userId: string,
  clientId: string,
) {
  const now = Date.now();
  const where = "where user_id = ? and client_id = ?";
  const [grants] = await env.DB.batch([
    env.DB.prepare(
      `update oauth_grants set revoked_at = ? ${where} and revoked_at is null`,
    ).bind(now, userId, clientId),
    env.DB.prepare(
      `update oauth_codes set consumed_at = ? ${where} and consumed_at is null`,
    ).bind(now, userId, clientId),
    env.DB.prepare(
      `update oauth_refresh_tokens set revoked_at = ? ${where} and revoked_at is null`,
    ).bind(now, userId, clientId),
    env.DB.prepare(
      `update oauth_access_tokens set revoked_at = ? ${where} and revoked_at is null`,
    ).bind(now, userId, clientId),
  ]);
  if (!grants.meta.changes) throw new HttpError(404, "App not found.");
}
