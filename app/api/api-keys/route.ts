import { createApiKey, listApiKeys } from "@/lib/server/api-key-store";
import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { ensureTenant } from "@/lib/server/tenant";

export async function GET(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    return Response.json(
      { apiKeys: await listApiKeys(user.id) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    await ensureTenant(user.id, user.email ?? undefined);
    const body = await request.json();
    return Response.json(await createApiKey(user.id, body.name), {
      status: 201,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
