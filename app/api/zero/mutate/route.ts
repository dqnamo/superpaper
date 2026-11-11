import { mustGetMutator } from "@rocicorp/zero";
import { handleMutateRequest } from "@rocicorp/zero/server";
import { errorResponse, requireUser } from "@/lib/server/control";
import { zeroDb } from "@/lib/server/zero";
import { mutators } from "@/lib/zero/mutators";

/**
 * zero-cache pushes the browser's mutations here. Each runs again on the
 * server, against Postgres, with the user taken from the session token, and
 * that run is the one that counts.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const ctx = { userId: user.id };
    return Response.json(
      await handleMutateRequest({
        dbProvider: zeroDb(),
        handler: (transact) =>
          transact((tx, name, args) =>
            mustGetMutator(mutators, name).fn({ args, tx, ctx }),
          ),
        request,
        userID: user.id,
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
