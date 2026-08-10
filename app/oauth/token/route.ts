import { HttpError } from "@/lib/server/control";
import { oauthError } from "@/lib/server/oauth-http";
import {
  exchangeAuthorizationCode,
  rotateRefreshToken,
} from "@/lib/server/oauth-store";

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const grantType = String(form.get("grant_type") ?? "");
    const clientId = String(form.get("client_id") ?? "");
    if (!clientId) throw new HttpError(400, "invalid_client");
    const tokens =
      grantType === "authorization_code"
        ? await exchangeAuthorizationCode({
            code: String(form.get("code") ?? ""),
            clientId,
            redirectUri: String(form.get("redirect_uri") ?? ""),
            codeVerifier: String(form.get("code_verifier") ?? ""),
            resource: form.get("resource")
              ? String(form.get("resource"))
              : undefined,
          })
        : grantType === "refresh_token"
          ? await rotateRefreshToken({
              refreshToken: String(form.get("refresh_token") ?? ""),
              clientId,
              scope: form.get("scope") ? String(form.get("scope")) : undefined,
              resource: form.get("resource")
                ? String(form.get("resource"))
                : undefined,
            })
          : (() => {
              throw new HttpError(400, "unsupported_grant_type");
            })();
    return Response.json(tokens, {
      headers: { "cache-control": "no-store", pragma: "no-cache" },
    });
  } catch (error) {
    return oauthError(error);
  }
}
