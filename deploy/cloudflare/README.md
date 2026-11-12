# superpaper-email (Cloudflare Worker)

Sends sign-in codes through Cloudflare Email Sending using the Worker's
`send_email` binding, so the app needs no Cloudflare API token, only a shared
secret.

- Deployed as `superpaper-email` on the `jp-814.workers.dev` subdomain.
- Sender: `Superpaper <login@mail.interfacedb.com>` (an already-onboarded
  sending domain). Email Sending requires the domain's DNS to be on Cloudflare;
  `superpaper.app`'s DNS is on Vercel, so it can't send from there until the
  domain moves to Cloudflare DNS and is onboarded under Email Service → Email
  Sending. Then change `FROM_ADDRESS` and `allowed_sender_addresses`.
- App settings: `EMAIL_WORKER_URL=https://superpaper-email.jp-814.workers.dev`
  and `EMAIL_WORKER_SECRET` (= the Worker's `SEND_SECRET`).

Bindings are listed at the top of `email-worker.js`. Deploy with the Workers
upload API (multipart: `metadata` + `email-worker.js` as an ES module), or
Wrangler with an equivalent `send_email` binding.
