import { revokeApiKey } from "@/lib/server/api-key-store";
import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";

type ApiKeyRouteContext = { params: Promise<{ apiKeyId: string }> };

export async function DELETE(request: Request, context: ApiKeyRouteContext) {
  try {
    const user = await requireSuperlayerUser(request);
    const { apiKeyId } = await context.params;
    await revokeApiKey(user.id, apiKeyId);
    return Response.json({ revoked: true });
  } catch (error) {
    return errorResponse(error);
  }
}
