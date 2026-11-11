import "server-only";
import { createApiKey } from "./api-key-store";
import { sendSignInCode, verifySignInCode } from "./auth";

/**
 * Headless sign-up for MCP clients and scripts: mailbox ownership is proven
 * with the same emailed code as the web app, and the reward is a `pp_` API
 * key instead of a browser session.
 */
export async function requestHeadlessMagicCode(emailInput: unknown) {
  return sendSignInCode(emailInput);
}

export async function exchangeHeadlessMagicCode(input: {
  email: unknown;
  code: unknown;
  name?: unknown;
}) {
  const { user, created } = await verifySignInCode(input.email, input.code);
  const credential = await createApiKey(
    user.id,
    input.name ?? "Headless API access",
  );
  return { ...credential, accountCreated: created };
}
