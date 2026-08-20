# Projectpaper

Projectpaper is a personal knowledge database with a deliberately split control plane. One Instant app stores accounts, tenant mappings, schema plans, and OAuth state; every signed-in user gets a separate long-lived Instant app for their schema and records. Tenant admin tokens are AES-256-GCM encrypted and never sent to the browser. After control-app authentication, the server mints an app-scoped user token and the browser uses Instant's local-first client directly for live queries and optimistic transactions.

## What is implemented

- Instant email magic-code authentication and first-login data-app provisioning.
- A starter Notes, Tags, and Tasks schema with many-to-many tagging and optional task-to-note links.
- A visual schema builder with validated previews, destructive-change warnings, ten-minute plans, fingerprints, explicit rename support in the API, and stale-plan rejection.
- Schema-derived entity routes with local-first live queries, optimistic CRUD, filtering, indexed sorting, pagination, typed dialogs, relation pickers, and delete confirmation. The workspace layout holds the session in a React context above the router, so both Instant clients stay connected across navigation while each route stays an ordinary App Router page.
- Saved views: named, parameterized InstantQL queries over one entity. Views are stored in the caller's own data app under a reserved `_views` entity, so a view created over MCP appears in the sidebar live. The browser resolves `$param` values immediately before starting its live query, while MCP runs are resolved and validated on the server. Data apps created before query views existed are migrated additively.
- A Chord-derived Base UI component layer, Radix gray/blue themes, system dark mode, mobile navigation, keyboard focus, press feedback, reduced motion, and property-specific transitions.
- OAuth 2.1 discovery, dynamic public-client registration, authorization code + mandatory PKCE S256, opaque HMAC-hashed tokens, refresh rotation/family revocation, resource binding, and revocation.
- Permanent, user-managed `pp_` API keys for headless MCP clients and future API/SDK access. Keys grant full Projectpaper access, are stored only as domain-separated HMAC hashes, and remain active until revoked.
- Stateless Streamable HTTP MCP at `/mcp` using `@modelcontextprotocol/server` v2 with `schema_get`, `schema_plan`, `schema_apply`, generic InstantDB-style `query` and `transact`, plus `views_list`, `views_run`, `views_create`, `views_update`, and `views_delete`.

## Local setup

```bash
pnpm install
cp .env.example .env.local
pnpm exec instant-cli --env .env.local init --title Projectpaper
pnpm dev
```

The required environment values are:

```dotenv
NEXT_PUBLIC_INSTANT_APP_ID=
INSTANT_APP_ADMIN_TOKEN=
INSTANT_PLATFORM_TOKEN=
DATA_APP_ENCRYPTION_KEY=
OAUTH_TOKEN_PEPPER=
APP_ORIGIN=http://localhost:3000
```

Create `INSTANT_PLATFORM_TOKEN` under Instant Dashboard → Settings → New Access Token. Generate both cryptographic keys with `openssl rand -base64 32`. The platform token and all admin tokens are server-only.

## Commands

```bash
pnpm check             # Biome formatting and linting
pnpm typecheck         # TypeScript
pnpm test              # unit tests
pnpm test:integration  # disposable Instant apps and cross-app isolation
pnpm test:e2e          # Playwright desktop and mobile
pnpm build             # production Next.js build
MCP_ACCESS_TOKEN=... pnpm mcp:smoke # official MCP client smoke test
SMOKE_USER_EMAIL=... pnpm oauth:smoke # production OAuth + MCP flow
```

The integration suite creates two temporary Instant apps, which Instant automatically expires. Production provisioning creates one long-lived app per account.

## OAuth and MCP

Point an OAuth-capable MCP client at:

```text
https://projectpaper-hyperaide.vercel.app/mcp
```

For a headless client, create an API key in **Settings → API keys** and send it
as a bearer token:

```http
Authorization: Bearer pp_...
```

API keys do not expire and grant all four Projectpaper scopes. The plaintext
key is shown once; revoke it from Settings if it is lost or no longer needed.
For Codex CLI, keep the key in an environment variable instead of writing it
directly to `config.toml`:

```bash
export PROJECTPAPER_API_KEY='pp_...'
codex mcp add projectpaper \
  --url https://projectpaper-hyperaide.vercel.app/mcp \
  --bearer-token-env-var PROJECTPAPER_API_KEY
```

### Create an account and API key with curl

The headless signup flow proves mailbox ownership with the same Instant magic
codes as the web app. Request a code:

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  --header 'content-type: application/json' \
  --data '{"email":"you@example.com"}' \
  https://projectpaper-hyperaide.vercel.app/api/auth/api-key/request
```

After the code arrives by email, exchange it for an API key:

```bash
curl --fail-with-body --silent --show-error \
  --request POST \
  --header 'content-type: application/json' \
  --data '{"email":"you@example.com","code":"123456","name":"My CLI"}' \
  https://projectpaper-hyperaide.vercel.app/api/auth/api-key/exchange
```

The exchange creates the Projectpaper account and private data app when needed,
then returns the plaintext `pp_` key once. It never returns the Instant refresh
token. Save the key immediately and revoke it later from Settings if needed.

The protected-resource and authorization-server metadata are exposed below `/.well-known/`. Public clients register at `/oauth/register`, request consent at `/oauth/authorize`, exchange or refresh at `/oauth/token`, and revoke at `/oauth/revoke`.

OAuth access tokens last one hour. Refresh tokens rotate on use, and identical
refresh retries within 30 seconds receive the same encrypted, persisted token
response so concurrent requests and lost responses do not disconnect a client.
Authorize each client installation independently; do not copy refresh tokens
between installations. For unattended integrations, prefer one revocable API
key per installation.

Schema writes always use a `schema_plan` → `schema_apply` sequence. `query` accepts structured InstantQL with nested relationships, selected fields, filters, indexed sorting, and top-level pagination. Top-level result sets default to 50 records and are capped at 100. `transact` atomically accepts up to 100 create, update, merge, link, unlink, and delete operations. Creates can declare a local `ref`, which later operations use as `@ref`; `dryRun: true` validates without writing. Committed record deletes and view deletes require `confirm: true`. The server validates every entity, field, filter, sort, relation, tenant, token audience, and scope against live state before touching a data app.

View tools reuse the `data:read` and `data:write` scopes, so existing clients do not need to re-consent. `views_create` derives a slug from the name, suffixing on collision, and validates the resolved InstantQL against the live schema. A complete JSON value such as `{ "$param": "system.today.start" }` resolves at query time; `system.now`, `system.today.start`, `system.today.end`, `system.timezone`, and stored `input.*` defaults are available. `views_run` accepts input overrides and an optional IANA timezone, then re-validates before querying.

The smoke command expects an OAuth access token with all four Projectpaper scopes. It connects through the official MCP v2 client, checks the tool catalog, adds and later removes a temporary field, and exercises generic query plus atomic create, update, and confirmed delete against Notes.

The OAuth smoke command is intended for deployment verification. It authenticates a named control-app user with the local admin credential, then verifies dynamic registration, PKCE, audience binding, code reuse rejection, scope enforcement, refresh rotation and idempotent retry handling, revocation, tenant provisioning, and the complete MCP smoke flow against `APP_ORIGIN`.
