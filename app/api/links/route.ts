import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import { linkRecords } from "@/lib/server/record-service";
import { getLiveSchema } from "@/lib/server/schema-service";

export async function POST(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const body = await request.json();
    const schema = await getLiveSchema(user.id);
    return Response.json(
      await linkRecords(
        user.id,
        schema,
        body.entity,
        body.id,
        body.label,
        body.targetIds,
        false,
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const body = await request.json();
    const schema = await getLiveSchema(user.id);
    return Response.json(
      await linkRecords(
        user.id,
        schema,
        body.entity,
        body.id,
        body.label,
        body.targetIds,
        true,
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
