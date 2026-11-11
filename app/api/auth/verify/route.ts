import { createSession, verifySignInCode } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/control";

/** Exchanges an emailed code for a session token. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { user } = await verifySignInCode(body.email, body.code);
    const token = await createSession(user.id);
    return Response.json(
      { token, user },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
