# Projectpaper InstantDB self-hosting

Projectpaper keeps its Next.js app on Vercel. Railway runs PostgreSQL, the
Instant API, and the Instant dashboard. Cloudflare R2 stores files and
Cloudflare Email sends magic codes.

## Pinned fork and images

- Fork: `https://github.com/dqnamo/instant`
- Server image: `ghcr.io/dqnamo/instant-server:0ac96bae80b4215cdf0353a6afc6658e20d04230`
- Dashboard image: `ghcr.io/dqnamo/instant-dashboard:0ac96bae80b4215cdf0353a6afc6658e20d04230`
- PostgreSQL image: `ghcr.io/instantdb/postgresql:postgresql-17-pg-hint-plan`

Never deploy `latest`. Pin both Instant images to the same successful workflow
commit. The fork adds `INSTANT_EMAIL_PROVIDER=cloudflare`; it calls Cloudflare's
Email Sending REST API without logging recipients or tokens.

## Railway topology

Create one EU project with three services:

1. `postgres`: the Instant PostgreSQL image, a volume at
   `/var/lib/postgresql/data`, and this start command:
   `postgres -c wal_level=logical -c max_replication_slots=10 -c max_wal_senders=10 -c shared_preload_libraries=pg_hint_plan -c random_page_cost=1.1`
2. `db-api`: the pinned custom server image, a volume at
   `/app/resources/config`, and port `8888`.
3. `db-dash`: the matching pinned dashboard image.

Keep PostgreSQL private. Give only `db-api` and `db-dash` public Railway
domains. Copy the variables in `railway-variables.example`, replacing every
placeholder. Configure a `$20` warning and `$30` hard cap before starting paid
services.

## R2

Create a private Standard bucket named `projectpaper-instant` and an API token
restricted to that bucket. Set `AWS_REGION=auto`. Use the account's R2 S3 API
origin for both `S3_ENDPOINT` and `S3_PUBLIC_ENDPOINT`; Instant uses path-style
SigV4 URLs, so do not substitute an R2 custom domain. Apply `r2-cors.json`, then
verify PUT, GET, HEAD, delete, and multipart upload from the final Vercel origin.

## Cloudflare Email

Enable Email Sending, verify the sender domain, and create a token with only
email-send permission. Set both `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_EMAIL_API_TOKEN`. Test dashboard and app magic-code emails before
migration.

## Guarded migration

No command below changes Instant Cloud until the final Vercel switch.

1. Record a redacted source inventory:

   ```bash
   mkdir -p .context/migration && chmod 700 .context/migration
   pnpm instant:migrate inventory \
     --out .context/migration/source-inventory.json
   ```

2. Rehearse all four app exports/restores. Record each old/new app ID and the
   new admin token in a private mapping:

   ```bash
   cp ops/instant/migration-mapping.example.json \
     .context/migration/mapping.json
   chmod 600 .context/migration/mapping.json
   ```

3. Restore the control app first. Dry-run the tenant remap against the restored
   control app:

   ```bash
   pnpm instant:migrate remap \
     --mapping .context/migration/mapping.json
   ```

4. Put Projectpaper into maintenance/read-only mode, wait at least 30 seconds,
   export every source app, calculate `shasum -a 256` for every backup, restore,
   and compare users, schemas, permissions, record counts, and files.
5. Apply the remap only after the final control backup hash and exact tenant
   count are known:

   ```bash
   pnpm instant:migrate remap \
     --mapping .context/migration/mapping.json \
     --apply \
     --backup-sha256 <64-character-control-backup-hash> \
     --confirm-app-count 3
   ```

6. Set these Vercel values and redeploy:

   ```dotenv
   INSTANT_API_URI=https://db-api.example.com
   NEXT_PUBLIC_INSTANT_API_URI=https://db-api.example.com
   NEXT_PUBLIC_INSTANT_WEBSOCKET_URI=wss://db-api.example.com/runtime/session
   NEXT_PUBLIC_INSTANT_APP_ID=<new-control-app-id>
   INSTANT_APP_ADMIN_TOKEN=<new-control-admin-token>
   INSTANT_PLATFORM_TOKEN=<new-platform-token>
   ```

7. Run `pnpm instant:self-host:smoke`, integration tests, OAuth/MCP smoke, magic
   code signup, file upload/download/delete, then remove maintenance mode.

Keep Instant Cloud read-only for seven days. After Railway accepts writes, do
not point production back at Cloud unless the newest Railway data is exported
and restored there first.

## Backups and rollback

Enable Railway daily/weekly/monthly volume snapshots. Add a nightly encrypted
`pg_dump` to a separate backup-only R2 bucket and perform a restore drill. Before
Railway receives writes, rollback is the old Vercel deployment. Afterwards,
rollback means restoring the newest Railway backup—not merely changing URLs.
