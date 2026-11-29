/**
 * Sends a sign-in code through the `superpaper-email` Worker
 * (deploy/cloudflare/email-worker.js), which holds the Email Sending binding
 * and fixes the sender. Without it, in local development (EMAIL_DEV_LOG=1),
 * the code is logged instead.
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
  if (!env.EMAIL_WORKER_URL || !env.EMAIL_WORKER_SECRET) {
    if (env.EMAIL_DEV_LOG === "1") {
      console.info(`[superpaper] sign-in code for ${email}: ${code}`);
      return;
    }
    throw new Error(
      "Set EMAIL_WORKER_URL and EMAIL_WORKER_SECRET to send sign-in codes.",
    );
  }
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
