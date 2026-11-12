// superpaper-email: sends Superpaper sign-in codes with Cloudflare Email
// Sending. Deployed as the `superpaper-email` Worker with these bindings:
//   EMAIL         send_email binding (allowed_sender_addresses: [FROM_ADDRESS])
//   FROM_ADDRESS  plain text, an address on an onboarded sending domain
//   FROM_NAME     plain text, "Superpaper"
//   SEND_SECRET   secret; the app sends it as `Authorization: Bearer …`
//                 (EMAIL_WORKER_SECRET in the app's environment)
// The sender is fixed here, so a leaked secret can only send Superpaper-shaped
// mail from that one address.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function timingSafeEqual(a, b) {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }
    const auth = request.headers.get("authorization") ?? "";
    if (
      !env.SEND_SECRET ||
      !timingSafeEqual(auth, `Bearer ${env.SEND_SECRET}`)
    ) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "invalid json" }, { status: 400 });
    }
    const { to, subject, text } = body ?? {};
    if (
      typeof to !== "string" ||
      !EMAIL_PATTERN.test(to) ||
      to.length > 254 ||
      typeof subject !== "string" ||
      subject.length > 200 ||
      typeof text !== "string" ||
      text.length > 5000
    ) {
      return Response.json({ error: "invalid message" }, { status: 400 });
    }
    try {
      const result = await env.EMAIL.send({
        from: { email: env.FROM_ADDRESS, name: env.FROM_NAME },
        to,
        subject,
        text,
      });
      return Response.json({ messageId: result.messageId });
    } catch (error) {
      return Response.json(
        {
          error: error.code ?? "send_failed",
          message: String(error.message ?? error),
        },
        { status: 502 },
      );
    }
  },
};
