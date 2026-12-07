import { isSuperpaperApiKey } from "@/lib/api-keys/core";
import { HttpError } from "@/lib/errors";
import type { ChangeContext } from "@/lib/history/spec";
import { verifyApiKey } from "./api-keys";
import { type SessionUser, verifySessionToken } from "./auth";
import { bearerToken } from "./http";

/** The signed-in person behind a request's `Authorization: Bearer` session. */
export async function requireUser(
  env: Env,
  request: Request,
): Promise<SessionUser> {
  const user = await verifySessionToken(env, bearerToken(request));
  if (!user) throw new HttpError(401, "Your session is invalid or expired.");
  return user;
}

/**
 * The owner of a request's data, by browser session or `pp_` API key. Only
 * schema and record routes accept keys, matching what a key can do over
 * MCP; account deletion, key management and OAuth consent stay on
 * `requireUser`, so a leaked key can't delete the account or mint more keys.
 */
export async function requireDataUser(
  env: Env,
  request: Request,
): Promise<{ id: string; context: ChangeContext }> {
  const token = bearerToken(request);
  if (isSuperpaperApiKey(token)) {
    const apiKey = await verifyApiKey(env, token);
    if (!apiKey) {
      throw new HttpError(401, "This API key is invalid or has been revoked.");
    }
    return {
      id: apiKey.userId,
      context: {
        actor: { type: "api_key", id: apiKey.id, name: apiKey.name },
        via: "api",
      },
    };
  }
  const user = await verifySessionToken(env, token);
  if (!user) throw new HttpError(401, "Your session is invalid or expired.");
  return { id: user.id, context: { actor: { type: "user" }, via: "app" } };
}
