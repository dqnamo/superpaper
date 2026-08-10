import { errorResponse, requireInstantUser } from "@/lib/server/control";
import { applySchemaPlan } from "@/lib/server/schema-service";

export async function POST(request: Request) {
  try {
    const user = await requireInstantUser(request);
    const body = await request.json();
    return Response.json({
      schema: await applySchemaPlan(user.id, body.planId),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
