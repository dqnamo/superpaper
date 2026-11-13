import { sendSignInCode } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/control";

/** Emails a sign-in code. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    return Response.json(await sendSignInCode(body.email));
  } catch (error) {
    return errorResponse(error);
  }
}
