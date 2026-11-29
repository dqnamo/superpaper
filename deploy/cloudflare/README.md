# Deploying Superpaper on Cloudflare

```
browser ──▶ superpaper.app (Next.js UI on Vercel)
              │  rewrites /api/*, /mcp, /oauth/{register,token,revoke}, /.well-known/*
              ▼
            superpaper-api Worker (workers/api)
              ├─ D1 "superpaper-control": users, sessions, API keys, OAuth
              ├─ Workspace Durable Object per person: schema, records, links, views
              └─ /sync WebSocket ◀── browser (directly; rewrites can't carry WebSockets)
            superpaper-email Worker: sends sign-in codes
```

Nothing else runs: no database server, no sync server, no connection limits
or regions to line up.

## 1. The API Worker

From `workers/api`:

1. Create the D1 database and put its id in `wrangler.jsonc`
   (`d1_databases[0].database_id`):

   ```bash
   pnpm exec wrangler d1 create superpaper-control
   pnpm exec wrangler d1 migrations apply superpaper-control --remote
   ```

2. Set `vars.APP_ORIGIN` in `wrangler.jsonc` to the app's origin
   (`https://superpaper.app`). OAuth tokens are bound to `${APP_ORIGIN}/mcp`,
   so it must not change.

3. Secrets:

   ```bash
   pnpm exec wrangler secret put OAUTH_TOKEN_PEPPER    # the value the Postgres deployment used
   pnpm exec wrangler secret put EMAIL_WORKER_URL      # https://superpaper-email.jp-814.workers.dev
   pnpm exec wrangler secret put EMAIL_WORKER_SECRET   # that Worker's SEND_SECRET
   pnpm exec wrangler secret put ADMIN_SECRET          # only while migrating; delete afterwards
   ```

   The pepper must be the old one: sessions, API keys and OAuth tokens are
   copied as hashes and only verify with it.

4. Deploy: `pnpm deploy:api` (from the repo root). Optionally give it a custom
   domain such as `api.superpaper.app` (Workers → superpaper-api → Domains);
   that is the origin the browser's sync socket connects to.

## 2. Moving the data from Postgres

`scripts/export-postgres.ts` copies everything and checks the copy. It reads
Postgres only, and is safe to run as often as you like.

```bash
cd workers/api
DATABASE_URL='postgres://…'  API_URL='https://superpaper-api.…' \
ADMIN_SECRET='…' node scripts/export-postgres.ts
```

- Shared rows go to D1: users, unexpired sessions (so nobody is signed out),
  API keys, OAuth clients, grants and unexpired tokens.
- Each workspace goes to its Durable Object, which must report the same
  record, link and view counts, the same schema fingerprint and the same
  digest of every record and link as Postgres. The script exits non-zero if
  anything differs.
- `--users <id|email>…` copies only some accounts; `--skip-control` only
  workspaces.

Writes made on the old deployment after a run are not copied, and once
someone has written to a workspace on Cloudflare, the script refuses to
replace it (`--force` overrides). The cut-over:

1. Run the script once to check everything copies cleanly. Re-running it is
   fine until the switch.
2. Stop writes to the old deployment: stop the Railway zero-cache service
   (browser writes) and, on Vercel, promote a deployment that doesn't serve
   the old API (for example the new build with `API_ORIGIN` unset, which
   shows the setup screen). Changes still queued in an open browser tab's
   Zero cache at that moment are not carried over.
3. Run the script again. It takes seconds.
4. Switch the app (below).
5. Once happy, `wrangler secret delete ADMIN_SECRET`, and retire PlanetScale
   and Railway.

## 3. The app on Vercel

Set one variable and redeploy:

| Variable | Value |
| --- | --- |
| `API_ORIGIN` | the Worker's URL, e.g. `https://api.superpaper.app` |

The rewrites are computed at build time, so redeploy after changing it. The
old variables (`DATABASE_URL`, `NEXT_PUBLIC_ZERO_CACHE_URL`,
`OAUTH_TOKEN_PEPPER`, `APP_ORIGIN`, `EMAIL_WORKER_*`) are no longer read by the
app and can be removed once the old deployment is retired.

## Checking it works

- `https://<api>/health` returns `OK`.
- Sign in, create a record, and open a second tab: it appears there within a
  second. Turn the network off, make a change, turn it back on: it arrives.
- `MCP_ACCESS_TOKEN=pp_… MCP_ENDPOINT=https://superpaper.app/mcp pnpm mcp:smoke`
- `SMOKE_SESSION_TOKEN=sps_… APP_ORIGIN=https://superpaper.app pnpm oauth:smoke`

## superpaper-email (sign-in codes)

Sends Superpaper sign-in codes through Cloudflare Email Sending using the
Worker's `send_email` binding, so the API Worker needs only a shared secret.

- Deployed as `superpaper-email` on the `jp-814.workers.dev` subdomain.
- Sender: `Superpaper <login@superpaper.app>`. The `superpaper.app` zone is
  on Cloudflare DNS and onboarded under Email Service → Email Sending
  (records on `cf-bounce.superpaper.app` and `_dmarc.superpaper.app`). The
  website records point straight at Vercel and must stay DNS-only (not
  proxied).
- The API Worker's `EMAIL_WORKER_URL` and `EMAIL_WORKER_SECRET` (= this
  Worker's `SEND_SECRET`) point at it.

Bindings are listed at the top of `email-worker.js`. Deploy with the Workers
upload API (multipart: `metadata` + `email-worker.js` as an ES module), or
Wrangler with an equivalent `send_email` binding.
