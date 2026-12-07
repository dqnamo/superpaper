import { HttpError } from "./http";

/** Whether sign-in codes can be sent (or, locally, logged). */
export function emailConfigured(env: Env): boolean {
  return Boolean(
    (env.EMAIL && env.EMAIL_FROM_ADDRESS) ||
      (env.EMAIL_WORKER_URL && env.EMAIL_WORKER_SECRET) ||
      env.EMAIL_DEV_LOG === "1",
  );
}

/**
 * Sends a sign-in code. In order of preference:
 *
 * 1. The Worker's own `send_email` binding (EMAIL), from EMAIL_FROM_ADDRESS
 *    on a sending domain onboarded in Email Service.
 * 2. The `superpaper-email` Worker (EMAIL_WORKER_URL + EMAIL_WORKER_SECRET).
 * 3. In local development (EMAIL_DEV_LOG=1), the log.
 */
export async function sendSignInCodeEmail(
  env: Env,
  email: string,
  code: string,
) {
  const message = {
    subject: `Your Superpaper code: ${code}`,
    text: `Your Superpaper sign-in code is ${code}.\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
  };
  if (env.EMAIL && env.EMAIL_FROM_ADDRESS) {
    try {
      await env.EMAIL.send({
        from: {
          email: env.EMAIL_FROM_ADDRESS,
          name: env.EMAIL_FROM_NAME ?? "Superpaper",
        },
        to: email,
        ...message,
      });
      return;
    } catch (error) {
      console.error("[superpaper] sign-in email failed", error);
      // On the Workers Free plan, mail only goes to verified addresses.
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "E_RECIPIENT_PLAN_RESTRICTED"
      ) {
        throw new HttpError(
          403,
          "This address can't get sign-in codes yet: verify it under Email Service → Destination addresses, or move the Worker to the Paid plan.",
        );
      }
      throw new Error("Could not send the sign-in email. Try again shortly.");
    }
  }
  if (env.EMAIL_WORKER_URL && env.EMAIL_WORKER_SECRET) {
    const response = await fetch(env.EMAIL_WORKER_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.EMAIL_WORKER_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ to: email, ...message }),
    });
    if (response.ok) return;
    const detail = await response.text().catch(() => "");
    console.error(
      `[superpaper] sign-in email failed (${response.status}): ${detail.slice(0, 500)}`,
    );
    throw new Error("Could not send the sign-in email. Try again shortly.");
  }
  if (env.EMAIL_DEV_LOG === "1") {
    console.info(`[superpaper] sign-in code for ${email}: ${code}`);
    return;
  }
  throw new HttpError(
    503,
    "Email sending isn't set up yet, so sign-in codes can't be sent. Set EMAIL_FROM_ADDRESS on the Worker (see the README).",
  );
}
