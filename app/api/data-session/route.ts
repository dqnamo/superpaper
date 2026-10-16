import { init } from "@superlayer/admin";
import { deleteAccount } from "@/lib/server/account";
import {
  errorResponse,
  HttpError,
  requireSuperlayerUser,
} from "@/lib/server/control";
import { getLiveSchema } from "@/lib/server/schema-service";
import { AccountDeletingError, ensureTenant } from "@/lib/server/tenant";

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const tenant = await ensureTenant(user.id, user.email ?? undefined).catch(
      async (error) => {
        // A deletion the person confirmed was interrupted. Finish it rather
        // than reopen a half-deleted workspace.
        if (error instanceof AccountDeletingError) {
          await deleteAccount(user.id);
          throw new HttpError(410, "This account has been deleted.");
        }
        throw error;
      },
    );
    const db = init({ appId: tenant.appId, adminToken: tenant.adminToken });
    const refreshToken = await db.auth.createToken({ id: user.id });
    const schema = await getLiveSchema(user.id);
    return Response.json({
      appId: tenant.appId,
      refreshToken,
      schema,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
