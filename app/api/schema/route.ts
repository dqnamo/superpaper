import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { getLiveSchema } from "@/lib/server/schema-service";

export async function GET(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    return Response.json({ schema: await getLiveSchema(user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}
