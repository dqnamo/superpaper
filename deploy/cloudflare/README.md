# Deploying Superpaper on Cloudflare

```
browser ──▶ superpaper.app (and api.superpaper.app): superpaper-api Worker (workers/api)
              ├─ static assets: the Vite + React web app (dist/, SPA fallback)
              ├─ /api, /mcp, /oauth/{register,token,revoke}, /.well-known, /sync, /admin
              ├─ D1 "superpaper-control": users, sessions, API keys, OAuth
              ├─ Workspace Durable Object per person: schema, records, links, views
              ├─ R2 "superpaper-backups": nightly snapshots
              └─ send_email binding: sign-in codes from login@superpaper.app
www.superpaper.app ──301──▶ superpaper.app (a redirect rule in the zone)
```

Deploy everything with `pnpm deploy:api` from the repo root: it builds the
web app into `dist/`, applies D1 migrations, then deploys the Worker with it.

`wrangler.jsonc` is shared with everyone who deploys their own copy, so
superpaper.app's own settings live in the dashboard (Worker → Settings) and
survive deploys (`keep_vars`):

- Variables: `APP_ORIGIN=https://superpaper.app`,
  `EMAIL_FROM_ADDRESS=login@superpaper.app`, `EMAIL_FROM_NAME=Superpaper`.
- Custom domains: `superpaper.app` and `api.superpaper.app`.

The web app moved off Vercel (Next.js) onto the Worker on 2026-12-07. To
roll back, point the `superpaper.app` A records back at Vercel
(216.150.1.129 and 216.150.16.129, DNS-only) and redeploy the last Next.js
commit there.

**Status:** the backend has been live since 2026-11-29 16:10 UTC
(`superpaper-api`, on `api.superpaper.app` and, since the app moved here,
`superpaper.app`), with D1
`superpaper-control` and R2 `superpaper-backups` (both Western Europe).
Production data was copied from PlanetScale and verified record by record
before the switch; Postgres's last write predates the copy, so nothing was
lost.

Rollback, if ever needed: promote the previous production deployment in
Vercel (it still talks to PlanetScale and Railway's zero-cache, which are
left running for now). Anything written on Cloudflare after 16:10 would not
be in Postgres. Once you're happy, retire PlanetScale `superpaper`, the
Railway zero-cache service, the `superpaper-email` Worker, and the unused
Vercel variables (`DATABASE_URL`, `NEXT_PUBLIC_ZERO_CACHE_URL`,
`OAUTH_TOKEN_PEPPER`, `APP_ORIGIN`, `EMAIL_WORKER_*`, and the old
Superlayer/Instant ones).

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
   pnpm exec wrangler secret put OAUTH_TOKEN_PEPPER    # openssl rand -base64 32
   pnpm exec wrangler secret put ADMIN_SECRET          # only while migrating or restoring
   ```

   The deployed Worker has a fresh pepper that nobody has seen. The Postgres
   deployment's pepper is stored write-only on Vercel and could not be read
   back, so existing sessions, `pp_` keys and OAuth tokens can't be carried
   over: after the cut-over, everyone signs in again by email (landing in
   their own, copied workspace), makes a new API key, and reconnects MCP
   clients. If the old pepper turns up, set it here before the cut-over and
   copy those tables too.

4. Deploy: `pnpm deploy:api` (from the repo root). The custom domain
   `api.superpaper.app` is in `wrangler.jsonc`; it is the origin the
   browser's sync socket connects to.

## 2. Moving the data from Postgres

`scripts/export-postgres.ts` copies everything and checks the copy. It reads
Postgres only, and is safe to run as often as you like. It needs a Postgres
connection string (PlanetScale → superpaper → Connect).

The first copy (2026-11-29) was made without one: workspaces were read
through production's own MCP API, record timestamps and the three small
accounts through PlanetScale's read-only query tool, and every workspace
was checked against Postgres (MD5 of every record's `data::text`, link ids,
views, timestamp sums) before and after loading.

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

## 3. The web app

The Worker serves it (see the top of this file); there is nothing else to
deploy. Until 2026-12-07 it was a Next.js app on Vercel that forwarded these
paths to the Worker.

## Backups and restores

Four layers, all on by default:

| What | How far back | How to restore |
| --- | --- | --- |
| Single changes, by anyone (change history) | 30 days | History page in the app, or MCP `undo` |
| Accounts, sessions, keys, OAuth (D1) | any minute, 30 days | `wrangler d1 time-travel restore superpaper-control --timestamp=…` |
| Each workspace (Durable Object SQLite) | any moment, 30 days | `POST /admin/restore/workspace` |
| Everything, nightly at 03:17 UTC (R2 `superpaper-backups`) | 90 days | `POST /admin/restore/backup` |

The admin routes need `ADMIN_SECRET`, which is normally unset. To restore,
set it (`wrangler secret put ADMIN_SECRET`, or in the dashboard under
Workers → superpaper-api → Settings), call the route, then delete it again.

```bash
A=https://api.superpaper.app; H="authorization: Bearer $ADMIN_SECRET"

curl -H "$H" $A/admin/workspace/<userId>            # counts, digest, version
curl -H "$H" $A/admin/backups                       # days with nightly backups
curl -H "$H" -X POST $A/admin/backup                # take one now

# Rewind one workspace to a moment (ISO time or ms). Returns `undo`, a
# bookmark that rewinds the rewind.
curl -H "$H" -X POST $A/admin/restore/workspace \
  -d '{"userId":"…","at":"2026-11-29T15:00:00Z"}'
curl -H "$H" -X POST $A/admin/restore/workspace -d '{"userId":"…","bookmark":"<undo>"}'

# Replace one workspace with a nightly backup.
curl -H "$H" -X POST $A/admin/restore/backup -d '{"userId":"…","day":"2026-11-29"}'
```

Point-in-time history starts a few minutes after a workspace is created, so
a brand-new workspace can only be restored from a nightly backup. (Tested on
the live Worker: rewound a workspace to a moment between two versions, then
undid the rewind; both came back exactly.)

Open browsers notice a restore and reload their copy (their version is ahead
of the restored one, so they get a full snapshot). Nightly backups are JSON
in the same shape `/admin/import/workspace` takes, so they are also a way out
of Cloudflare.

## Checking it works

- `https://<api>/health` returns `OK`.
- Sign in, create a record, and open a second tab: it appears there within a
  second. Turn the network off, make a change, turn it back on: it arrives.
- `MCP_ACCESS_TOKEN=pp_… MCP_ENDPOINT=https://superpaper.app/mcp pnpm mcp:smoke`
- `SMOKE_SESSION_TOKEN=sps_… APP_ORIGIN=https://superpaper.app pnpm oauth:smoke`

## Sign-in email

The API Worker sends sign-in codes itself through its `send_email` binding,
from `login@superpaper.app`. The `superpaper.app` zone is on Cloudflare DNS
and onboarded under Email Service → Email Sending (records on
`cf-bounce.superpaper.app` and `_dmarc.superpaper.app`). `superpaper.app`
and `api.superpaper.app` are the Worker's custom domains.

`deploy/cloudflare/email-worker.js` (the `superpaper-email` Worker) is what
the Postgres deployment uses. It can be deleted after the cut-over; the API
Worker still falls back to it if `EMAIL_WORKER_URL` and `EMAIL_WORKER_SECRET`
are set and the binding isn't.
