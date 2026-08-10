import { oauthError } from "@/lib/server/oauth-http";
import { revokeToken } from "@/lib/server/oauth-store";

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const token = String(form.get("token") ?? "");
    if (token) await revokeToken(token);
    return new Response(null, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return oauthError(error);
  }
}
