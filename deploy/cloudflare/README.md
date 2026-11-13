# superpaper-email (Cloudflare Worker)

Sends sign-in codes through Cloudflare Email Sending using the Worker's
`send_email` binding, so the app needs no Cloudflare API token, only a shared
secret.

- Deployed as `superpaper-email` on the `jp-814.workers.dev` subdomain.
- Sender: `Superpaper <login@superpaper.app>`. The `superpaper.app` zone is
  on Cloudflare DNS and onboarded under Email Service → Email Sending
  (records on `cf-bounce.superpaper.app` and `_dmarc.superpaper.app`). The
  website records point straight at Vercel and must stay DNS-only (not
  proxied).
- App settings: `EMAIL_WORKER_URL=https://superpaper-email.jp-814.workers.dev`
  and `EMAIL_WORKER_SECRET` (= the Worker's `SEND_SECRET`).

Bindings are listed at the top of `email-worker.js`. Deploy with the Workers
upload API (multipart: `metadata` + `email-worker.js` as an ES module), or
Wrangler with an equivalent `send_email` binding.
