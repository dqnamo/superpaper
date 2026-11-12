import "server-only";
import { getServerEnv } from "./env";

/**
 * Sends the sign-in code, through the first configured provider:
 *
 * 1. EMAIL_WORKER_URL + EMAIL_WORKER_SECRET: the `superpaper-email` Cloudflare
 *    Worker (deploy/cloudflare/email-worker.js), which sends with its
 *    Email Sending binding and fixes the sender address itself.
 * 2. CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_EMAIL_API_TOKEN: the Email Sending REST API.
 * 3. RESEND_API_KEY: Resend.
 *
 * In local development with none of them, the code is printed to the log.
 */
export async function sendSignInCodeEmail(email: string, code: string) {
  const env = getServerEnv();
  const message = {
    subject: `Your Superpaper code: ${code}`,
    text: `Your Superpaper sign-in code is ${code}.\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
  };
  if (env.EMAIL_WORKER_URL && env.EMAIL_WORKER_SECRET) {
    await check(
      await fetch(env.EMAIL_WORKER_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.EMAIL_WORKER_SECRET}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ to: email, ...message }),
      }),
    );
    return;
  }
  const cloudflare =
    env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_EMAIL_API_TOKEN;
  if (!cloudflare && !env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Configure an email provider (EMAIL_WORKER_URL, Cloudflare, or Resend) to send sign-in codes.",
      );
    }
    console.info(`[superpaper] sign-in code for ${email}: ${code}`);
    return;
  }
  if (!env.EMAIL_FROM) {
    throw new Error("Set EMAIL_FROM to an address on your sending domain.");
  }
  const response = cloudflare
    ? await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${env.CLOUDFLARE_EMAIL_API_TOKEN}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            from: parseAddress(env.EMAIL_FROM),
            to: [email],
            ...message,
          }),
        },
      )
    : await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], ...message }),
      });
  await check(response);
}

async function check(response: Response) {
  if (response.ok) return;
  const detail = await response.text().catch(() => "");
  console.error(
    `[superpaper] sign-in email failed (${response.status}): ${detail.slice(0, 500)}`,
  );
  throw new Error("Could not send the sign-in email. Try again shortly.");
}

/** "Name <a@b.c>" → { name, address }; a bare address stays a string. */
function parseAddress(
  value: string,
): string | { name: string; address: string } {
  const match = value.match(/^\s*(.+?)\s*<([^>]+)>\s*$/);
  return match
    ? { name: match[1].replace(/^"|"$/g, ""), address: match[2] }
    : value.trim();
}
