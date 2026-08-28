import { init } from "@instantdb/admin";
import { errorResponse, requireInstantUser } from "@/lib/server/control";
import { getServerEnv } from "@/lib/server/env";
import { getLiveSchema } from "@/lib/server/schema-service";
import { ensureTenant } from "@/lib/server/tenant";

export async function POST(request: Request) {
  try {
    const user = await requireInstantUser(request);
    const tenant = await ensureTenant(user.id, user.email ?? undefined);
    const db = init({
      apiURI: getServerEnv().INSTANT_API_URI,
      appId: tenant.appId,
      adminToken: tenant.adminToken,
    });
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
