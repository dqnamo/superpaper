import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { createSchemaPlan } from "@/lib/server/schema-service";

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const body = await request.json();
    const plan = await createSchemaPlan(user.id, body.schema, body.renames);
    return Response.json({ plan });
  } catch (error) {
    return errorResponse(error);
  }
}
