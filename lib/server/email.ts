import "server-only";
import { getServerEnv } from "./env";

/**
 * Sends the sign-in code through Resend when RESEND_API_KEY is set.
 * Otherwise (local development) the code is printed to the server log.
 */
export async function sendSignInCodeEmail(email: string, code: string) {
  const env = getServerEnv();
  if (!env.RESEND_API_KEY) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY is required to send sign-in codes.");
    }
    console.info(`[superpaper] sign-in code for ${email}: ${code}`);
    return;
  }
  if (!env.EMAIL_FROM) {
    throw new Error("Set EMAIL_FROM to a sender on your Resend domain.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: `Your Superpaper code: ${code}`,
      text: `Your Superpaper sign-in code is ${code}.\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
    }),
  });
  if (!response.ok) {
    throw new Error(`Could not send the sign-in email (${response.status}).`);
  }
}
