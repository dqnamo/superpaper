import { errorResponse } from "@/lib/server/control";
import { requestHeadlessMagicCode } from "@/lib/server/headless-auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    return Response.json(await requestHeadlessMagicCode(body.email), {
      status: 202,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
