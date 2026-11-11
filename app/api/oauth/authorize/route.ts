import { errorResponse, requireUser } from "@/lib/server/control";
import { finishAuthorization } from "@/lib/server/oauth-store";

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const body = await request.json();
    const redirect = await finishAuthorization(user.id, {
      clientId: body.clientId,
      redirectUri: body.redirectUri,
      responseType: body.responseType,
      codeChallenge: body.codeChallenge,
      codeChallengeMethod: body.codeChallengeMethod,
      scope: body.scope,
      state: body.state,
      resource: body.resource,
      approved: body.approved === true,
    });
    return Response.json({ redirect });
  } catch (error) {
    return errorResponse(error);
  }
}
