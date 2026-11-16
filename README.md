# Superpaper

Superpaper is a personal knowledge database. Everything lives in Postgres: accounts, sign-in, OAuth and API keys in ordinary server-only tables, and each person's schema, records, links and saved views in four workspace tables, always scoped by `user_id`. [Zero](https://zero.rocicorp.dev) syncs a person's workspace into their browser, so reads are instant and work offline, and writes apply locally at once and are confirmed by the server a moment later. Records of every user-defined entity share one `records` table with their fields in a `jsonb` column, so editing the schema changes metadata rather than DDL. The same SuperQL evaluator (`lib/data/engine.ts`) and write logic (`lib/data/transaction.ts`) run in the browser and on the server, so the sidebar, the API and MCP always agree.

## What is implemented

- Email one-time-code sign-in with bearer sessions (codes and session tokens are stored only as peppered HMACs). The first sign-in creates the workspace with the starter schema.
- Self-serve account deletion in Settings, confirmed by typing the account's email address. Every row the person owns references their user row with `on delete cascade`, so deletion is one atomic statement.
- A starter Notes, Tags, and Tasks schema with many-to-many tagging and optional task-to-note links.
- A visual schema builder with validated previews, destructive-change warnings, ten-minute plans, fingerprints, explicit rename support in the API, and stale-plan rejection. Applying a plan moves renamed values, drops deleted fields and entities, and refuses if existing records break a tightened rule (a newly required or unique field, a type change, a relation becoming has-one).
- Schema-derived entity routes with local-first live queries, optimistic CRUD, filtering, indexed sorting, pagination, typed dialogs, relation pickers, and delete confirmation. The workspace layout holds one Zero client above the router, so it stays connected across navigation while each route stays an ordinary App Router page. If the server rejects a change the browser already showed, it is rolled back and a banner says why.
- Saved views: named, parameterized SuperQL queries over one entity. Views are synced like records, so a view created over MCP appears in the sidebar live. The browser resolves `$param` values immediately before starting its live query, while MCP runs are resolved and validated on the server.
- A Chord-derived Base UI component layer, Radix gray/blue themes, system dark mode, mobile navigation, keyboard focus, press feedback, reduced motion, and property-specific transitions.
- OAuth 2.1 discovery, dynamic public-client registration, authorization code + mandatory PKCE S256, opaque HMAC-hashed tokens, refresh rotation/family revocation, resource binding, and revocation. The consent screen validates the request before rendering and shows where approval sends the code (the redirect host, a local app, or an app scheme), since anyone can register a client under any name. Pages refuse to be framed.
- Permanent, user-managed `pp_` API keys for headless MCP clients and the REST schema and record API. Keys grant full data access, are stored only as domain-separated HMAC hashes, and remain active until revoked.
- Stateless Streamable HTTP MCP at `/mcp` using `@modelcontextprotocol/server` v2 with `schema_get`, `schema_plan`, `schema_apply`, generic SuperQL `query` and `transact`, plus `views_list`, `views_run`, `views_create`, `views_update`, and `views_delete`.

## Local setup

You need Docker (for Postgres) and Node 24.

```bash
pnpm install
cp .env.example .env.local     # then set OAUTH_TOKEN_PEPPER (openssl rand -base64 32)
docker run -d --name superpaper-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=pass -e POSTGRES_DB=superpaper \
  postgres:17 -c wal_level=logical -c max_connections=200
pnpm db:migrate
pnpm dev:zero                  # zero-cache on :4848 (separate terminal)
pnpm dev                       # the app on :3000
```

Sign-in codes are sent by a small Cloudflare Worker (`deploy/cloudflare`,
`EMAIL_WORKER_URL` + `EMAIL_WORKER_SECRET`). Without email settings, codes are
printed in the `pnpm dev` log.
Deploying to PlanetScale and Railway is covered in
[`deploy/railway/README.md`](deploy/railway/README.md), and moving existing
data off Superlayer in [`scripts/migration/README.md`](scripts/migration/README.md).

## Commands

```bash
pnpm check             # Biome formatting and linting
pnpm typecheck         # TypeScript
pnpm test              # unit tests
pnpm test:integration  # Postgres-backed tests (needs TEST_DATABASE_URL)
pnpm test:e2e          # Playwright desktop and mobile
pnpm build             # production Next.js build
pnpm db:migrate        # apply db/migrations
MCP_ACCESS_TOKEN=... pnpm mcp:smoke # official MCP client smoke test
SMOKE_USER_EMAIL=... pnpm oauth:smoke # OAuth + MCP flow (needs DATABASE_URL)
```

The integration suite creates a fresh, migrated database per test file on any
Postgres you point it at, and drops it afterwards:

```bash
TEST_DATABASE_URL=postgres://postgres:pass@localhost:5432/postgres pnpm test:integration
```

## OAuth and MCP

Point an OAuth-capable MCP client at:

```text
https://superpaper.app/mcp
```

For a headless client, create an API key in **Settings → API keys** and send it
as a bearer token:

```http
Authorization: Bearer pp_...
```

API keys do not expire and grant all four Superpaper scopes. The plaintext
key is shown once; revoke it from Settings if it is lost or no longer needed.
For Codex CLI, keep the key in an environment variable instead of writing it
directly to `config.toml`:

```bash
export SUPERPAPER_API_KEY='pp_...'
codex mcp add superpaper \
  --url https://superpaper.app/mcp \
  --bearer-token-env-var SUPERPAPER_API_KEY
```

### REST API with an API key

The same `pp_` key works on the schema and record routes, for servers that
would rather not speak MCP:

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  --header "authorization: Bearer $SUPERPAPER_API_KEY" \
  --header 'content-type: application/json' \
  --data '{"data":{"title":"Hello","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}}' \
  https://superpaper.app/api/entities/notes
```

Keys are accepted on `/api/entities/{entity}` (GET, POST, PATCH, DELETE),
`/api/links`, `/api/schema`, `/api/schema/plan` and `/api/schema/apply`.
Account deletion, API key management and OAuth consent still require a signed-in
browser session, so a leaked key cannot delete the account or create more keys.

### Create an account and API key with curl

The headless signup flow proves mailbox ownership with the same emailed codes
as the web app. Request a code:

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  --header 'content-type: application/json' \
  --data '{"email":"you@example.com"}' \
  https://superpaper.app/api/auth/api-key/request
```

After the code arrives by email, exchange it for an API key:

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  --header 'content-type: application/json' \
  --data '{"email":"you@example.com","code":"123456","name":"My CLI"}' \
  https://superpaper.app/api/auth/api-key/exchange
```

The exchange creates the Superpaper account and workspace when needed, then
returns the plaintext `pp_` key once. It never returns a browser session token. Save the key immediately and revoke it later from Settings if needed.

The protected-resource and authorization-server metadata are exposed below `/.well-known/`. Public clients register at `/oauth/register`, request consent at `/oauth/authorize`, exchange or refresh at `/oauth/token`, and revoke at `/oauth/revoke`.

Schema writes always use a `schema_plan` → `schema_apply` sequence. `query` accepts structured SuperQL with nested relationships, selected fields, filters, indexed sorting, and top-level pagination. Top-level result sets default to 50 records and are capped at 100. `transact` atomically accepts up to 100 create, update, merge, link, unlink, and delete operations. Creates can declare a local `ref`, which later operations use as `@ref`; `dryRun: true` validates without writing. Committed record deletes and view deletes require `confirm: true`. The server validates every entity, field, filter, sort, relation, owner, token audience, and scope against live state before writing.

View tools reuse the `data:read` and `data:write` scopes, so existing clients do not need to re-consent. `views_create` derives a slug from the name, suffixing on collision, and validates the resolved SuperQL against the live schema. A complete JSON value such as `{ "$param": "system.today.start" }` resolves at query time; `system.now`, `system.today.start`, `system.today.end`, `system.timezone`, and stored `input.*` defaults are available. `views_run` accepts input overrides and an optional IANA timezone, then re-validates before querying.

The smoke command expects an OAuth access token with all four Superpaper scopes. It connects through the official MCP v2 client, checks the tool catalog, adds and later removes a temporary field, and exercises generic query plus atomic create, update, and confirmed delete against Notes.

The OAuth smoke command is intended for deployment verification. It signs in a named user by writing a short-lived session straight into the database (so it needs that deployment's `DATABASE_URL` and `OAUTH_TOKEN_PEPPER`), then verifies dynamic registration, PKCE, audience binding, code reuse rejection, scope enforcement, refresh rotation and reuse detection, revocation, and the complete MCP smoke flow against `APP_ORIGIN`.
