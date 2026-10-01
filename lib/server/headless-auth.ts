import "server-only";
import type { User } from "@superlayer/admin";
import {
  normalizeHeadlessEmail,
  normalizeMagicCode,
} from "@/lib/api-keys/headless-auth";
import { createApiKey } from "./api-key-store";
import { controlDb, HttpError } from "./control";
import { ensureTenant } from "./tenant";

function validation<T>(normalize: (value: unknown) => T, value: unknown): T {
  try {
    return normalize(value);
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid request.",
    );
  }
}

export async function requestHeadlessMagicCode(emailInput: unknown) {
  const email = validation(normalizeHeadlessEmail, emailInput);
  try {
    // The admin SDK response includes the code. Deliberately discard it so
    // possession of the mailbox remains the proof of account ownership.
    await controlDb().auth.sendMagicCode(email);
  } catch {
    throw new HttpError(
      429,
      "Could not send a magic code. Wait a moment and try again.",
    );
  }
  return { sent: true as const };
}

export async function exchangeHeadlessMagicCode(input: {
  email: unknown;
  code: unknown;
  name?: unknown;
}) {
  const email = validation(normalizeHeadlessEmail, input.email);
  const code = validation(normalizeMagicCode, input.code);
  let result: { user: User; created: boolean };
  try {
    result = await controlDb().auth.checkMagicCode(email, code);
  } catch {
    throw new HttpError(401, "The magic code is invalid or expired.");
  }
  await ensureTenant(result.user.id, result.user.email ?? email);
  const credential = await createApiKey(
    result.user.id,
    input.name ?? "Headless API access",
  );
  return { ...credential, accountCreated: result.created };
}
