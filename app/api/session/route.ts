import { deleteSession } from "@/lib/server/auth";
import { errorResponse, requireUser } from "@/lib/server/control";
import { getLiveSchema } from "@/lib/server/schema-service";

/** The signed-in person and their current schema. */
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    return Response.json(
      { user, schema: await getLiveSchema(user.id) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Signs out: the session token stops working everywhere. */
export async function DELETE(request: Request) {
  try {
    const authorization = request.headers.get("authorization");
    if (authorization?.startsWith("Bearer ")) {
      await deleteSession(authorization.slice(7));
    }
    return Response.json({ signedOut: true });
  } catch (error) {
    return errorResponse(error);
  }
}
