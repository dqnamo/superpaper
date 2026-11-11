import { mustGetQuery } from "@rocicorp/zero";
import { handleQueryRequest } from "@rocicorp/zero/server";
import { errorResponse, requireUser } from "@/lib/server/control";
import { queries } from "@/lib/zero/queries";
import { schema } from "@/lib/zero/schema";

/**
 * zero-cache asks here what each named query means for this person. It
 * forwards the browser's session token as the Authorization header.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const ctx = { userId: user.id };
    return Response.json(
      await handleQueryRequest({
        handler: (name, args) => mustGetQuery(queries, name).fn({ args, ctx }),
        schema,
        request,
        userID: user.id,
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
