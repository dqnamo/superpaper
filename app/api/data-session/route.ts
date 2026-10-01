import { init } from "@superlayer/admin";
import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { getLiveSchema } from "@/lib/server/schema-service";
import { ensureTenant } from "@/lib/server/tenant";

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const tenant = await ensureTenant(user.id, user.email ?? undefined);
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
