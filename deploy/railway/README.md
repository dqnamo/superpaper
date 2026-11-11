# Deploying Superpaper: PlanetScale + Railway

```
browser ──HTTPS──▶ Next.js app (Vercel or similar) ──▶ PlanetScale Postgres
   │                       ▲                                 │
   └──WebSocket──▶ zero-cache (Railway) ──/api/zero/*──┘      │
                           └────── logical replication ◀──────┘
```

- **Postgres (PlanetScale)** is the source of truth.
- **zero-cache (Railway)** keeps a SQLite replica of the four workspace tables
  and syncs each person's rows to their browser over a WebSocket. It asks the
  app what queries mean (`/api/zero/query`) and sends writes to the app
  (`/api/zero/mutate`), forwarding the person's session token each time.
- **The Next.js app** serves the UI, the API, MCP and OAuth, and runs every
  write authoritatively against Postgres.

Put all three in the same region. Superpaper runs in US East: PlanetScale
**AWS us-east-1**, Railway **us-east4** (Virginia), and Vercel functions in
**iad1** (pinned in `vercel.json`).

## 1. PlanetScale Postgres

1. Create a **Postgres** database (version 15 or newer).
2. In the cluster parameters set `wal_level` = `logical` (Zero replicates
   with logical replication) and raise `max_connections` as far as the
   cluster size allows (50 on small clusters). It doesn't change the price;
   the zero-cache variables below cap Zero at about 20 connections.
3. Use the **`default` role's** credentials. Roles you create yourself can't
   create replication slots.
4. Note both connection strings:
   - **direct** (port 5432): used only by zero-cache's `ZERO_UPSTREAM_DB`
     and by migrations;
   - **pooled** (PgBouncer, port 6432): everything else.
5. Run the migrations against the direct URL:

   ```bash
   DATABASE_URL_DIRECT='postgres://…:5432/…?sslmode=require' pnpm db:migrate
   ```

   This creates the tables and the `zero_data` publication (just the
   workspace tables, so token hashes are never replicated).

High availability: a logical replication slot doesn't survive a failover to a
standby by default. If you turn on replicas, set
`ZERO_UPSTREAM_PG_REPLICATION_SLOT_FAILOVER=true` on zero-cache and follow
Zero's PlanetScale notes to register the slot
(https://zero.rocicorp.dev/docs/connecting-to-postgres).

## 2. zero-cache on Railway

1. New service from the Docker image `rocicorp/zero:1.11.5` (the version
   pinned in `deploy/railway/Dockerfile`), or from this repository with root
   directory `deploy/railway`, where `railway.json` sets the same options.
   Run one replica, health-check `/keepalive` with a 600 s timeout.
2. **Add a volume** mounted at `/data`. The replica lives there, and keeping
   it across deploys saves a full re-sync.
3. **Networking:** generate a public domain on port **4848**. WebSockets work
   out of the box.
4. **Variables:**

   | Variable | Value |
   | --- | --- |
   | `ZERO_UPSTREAM_DB` | PlanetScale **direct** URL |
   | `ZERO_CVR_DB` | PlanetScale **pooled** URL |
   | `ZERO_CHANGE_DB` | PlanetScale **pooled** URL |
   | `ZERO_REPLICA_FILE` | `/data/replica.db` |
   | `ZERO_APP_PUBLICATIONS` | `zero_data` |
   | `ZERO_QUERY_URL` | `https://<app>/api/zero/query` |
   | `ZERO_MUTATE_URL` | `https://<app>/api/zero/mutate` |
   | `ZERO_ENABLE_CRUD_MUTATIONS` | `false` |
   | `ZERO_ADMIN_PASSWORD` | a long random string |
   | `PORT` | `4848` |
   | `ZERO_NUM_SYNC_WORKERS` | `2` |
   | `ZERO_UPSTREAM_MAX_CONNS` | `4` |
   | `ZERO_CVR_MAX_CONNS` | `8` |

The first start copies the workspace tables into the replica, which can take a
few minutes on a large database. The health check allows up to 10 minutes.

**Upgrading Zero:** bump `@rocicorp/zero` in `package.json` and the tag in
`deploy/railway/Dockerfile` in the same commit. Deploy zero-cache first, then
the app.

## 3. The Next.js app

Set these on the app's host (Vercel or similar):

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | PlanetScale **pooled** URL |
| `NEXT_PUBLIC_ZERO_CACHE_URL` | `https://<railway-domain>` |
| `OAUTH_TOKEN_PEPPER` | **the same value as the Superlayer deployment** (existing API keys and MCP connections depend on it) |
| `APP_ORIGIN` | **the same origin as before** (OAuth tokens are bound to `${APP_ORIGIN}/mcp`) |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account that sends sign-in emails |
| `CLOUDFLARE_EMAIL_API_TOKEN` | API token with Email Sending permission |
| `EMAIL_FROM` | e.g. `Superpaper <login@mail.your-domain>` on an enabled Cloudflare sending domain |

(`RESEND_API_KEY` works instead of the two Cloudflare variables.)

The old `NEXT_PUBLIC_SUPERLAYER_APP_ID`, `SUPERLAYER_*` and
`DATA_APP_ENCRYPTION_KEY` variables are no longer read by the app. Keep them
until the data migration (`scripts/migration/README.md`) is signed off,
because the export script needs them.

## Checking it works

- `https://<railway-domain>/keepalive` returns `OK`.
- Sign in, create a record, and open a second tab: the record appears there
  within a second.
- `MCP_ACCESS_TOKEN=pp_… MCP_ENDPOINT=https://<app>/mcp pnpm mcp:smoke`
