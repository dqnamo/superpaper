import { createApiKey, listApiKeys } from "@/lib/server/api-key-store";
import { errorResponse, requireUser } from "@/lib/server/control";

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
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
    const user = await requireUser(request);
    const body = await request.json();
    return Response.json(await createApiKey(user.id, body.name), {
      status: 201,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
