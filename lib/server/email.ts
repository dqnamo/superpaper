import "server-only";
import { getServerEnv } from "./env";

/**
 * Sends the sign-in code. Uses Cloudflare Email Sending when
 * CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN are set, otherwise
 * Resend when RESEND_API_KEY is set. In local development with neither, the
 * code is printed to the server log instead.
 */
export async function sendSignInCodeEmail(email: string, code: string) {
  const env = getServerEnv();
  const message = {
    subject: `Your Superpaper code: ${code}`,
    text: `Your Superpaper sign-in code is ${code}.\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
  };
  const cloudflare =
    env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_EMAIL_API_TOKEN;
  if (!cloudflare && !env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN (or RESEND_API_KEY) to send sign-in codes.",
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
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error(
      `[superpaper] sign-in email failed (${response.status}): ${detail.slice(0, 500)}`,
    );
    throw new Error("Could not send the sign-in email. Try again shortly.");
  }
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
