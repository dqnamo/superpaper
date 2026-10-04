import { errorResponse, requireSuperlayerUser } from "@/lib/server/control";
import {
  createRecord,
  deleteRecord,
  listRecords,
  updateRecord,
} from "@/lib/server/record-service";

type EntityRouteContext = { params: Promise<{ entity: string }> };

export async function GET(request: Request, context: EntityRouteContext) {
  try {
    const user = await requireSuperlayerUser(request);
    const { entity } = await context.params;
    const url = new URL(request.url);
    const sortField = url.searchParams.get("sort");
    const direction =
      url.searchParams.get("direction") === "asc" ? "asc" : "desc";
    const filters = url.searchParams.get("filters");
    return Response.json(
      await listRecords(user.id, entity, {
        limit: Number(url.searchParams.get("limit") ?? 50),
        offset: Number(url.searchParams.get("offset") ?? 0),
        sort: sortField ? { field: sortField, direction } : undefined,
        filters: filters ? JSON.parse(filters) : undefined,
      }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: EntityRouteContext) {
  try {
    const user = await requireSuperlayerUser(request);
    const { entity } = await context.params;
    const body = await request.json();
    return Response.json(await createRecord(user.id, entity, body.data), {
      status: 201,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: EntityRouteContext) {
  try {
    const user = await requireSuperlayerUser(request);
    const { entity } = await context.params;
    const body = await request.json();
    return Response.json(
      await updateRecord(user.id, entity, body.id, body.data),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: EntityRouteContext) {
  try {
    const user = await requireSuperlayerUser(request);
    const { entity } = await context.params;
    const body = await request.json();
    if (body.confirm !== true)
      return Response.json(
        { error: "Deletion requires confirm: true." },
        { status: 400 },
      );
    return Response.json(await deleteRecord(user.id, entity, body.id));
  } catch (error) {
    return errorResponse(error);
  }
}
