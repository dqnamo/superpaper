import { errorResponse } from "@/lib/server/control";
import { exchangeHeadlessMagicCode } from "@/lib/server/headless-auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    return Response.json(
      await exchangeHeadlessMagicCode({
        email: body.email,
        code: body.code,
        name: body.name,
      }),
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
