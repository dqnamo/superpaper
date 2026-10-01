import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { ensureTenant } from "@/lib/server/tenant";

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const tenant = await ensureTenant(user.id, user.email ?? undefined);
    return Response.json({ status: "ready", appId: tenant.appId });
  } catch (error) {
    return errorResponse(error);
  }
}
