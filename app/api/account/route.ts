import { deleteAccount } from "@/lib/server/account";
import {
  errorResponse,
  HttpError,
  requireSuperlayerUser,
} from "@/lib/server/control";

export async function DELETE(request: Request) {
  try {
    const user = await requireSuperlayerUser(request);
    const body = await request.json().catch(() => ({}));
    // The person types their email address to confirm, in the API as in the UI.
    const confirm =
      typeof body.confirm === "string" ? body.confirm.trim().toLowerCase() : "";
    if (!user.email || confirm !== user.email.toLowerCase()) {
      throw new HttpError(400, "Type your email address to confirm.");
    }
    await deleteAccount(user.id);
    return Response.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
