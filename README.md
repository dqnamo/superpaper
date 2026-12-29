# Superpaper

Superpaper is a personal knowledge database, built on Cloudflare.

```
browser ──HTTPS + WebSocket /sync──▶ superpaper.app: the superpaper-api Worker
                                       ├─ static assets: the Vite + React app (dist/)
                                       ├─ /api, /mcp, /oauth, /sync, /.well-known, /admin
                                       ├─▶ D1: accounts, sessions, API keys, OAuth
                                       └─▶ Workspace Durable Object per person (SQLite)
```

- **Each person's workspace is a Durable Object** with its own SQLite database: their schema, records, links, saved views and schema plans. It handles one event at a time, so writes need no locks, and there is no `user_id` anywhere inside it. Records of every user-defined entity share one `records` table with their fields as JSON, so editing the schema changes metadata rather than DDL.
- **D1 holds what is shared**: users, sign-in codes, sessions, API keys and OAuth state, every secret stored only as a peppered HMAC.
- **The `superpaper-api` Worker** (`workers/api`) serves the JSON API, MCP, OAuth and the sync socket, and the web app's files (Workers static assets), so everything lives at one origin. Its own paths run the Worker first (`run_worker_first` in `wrangler.jsonc`); any other path is a file, or `index.html` for the app's routes.
- **The web app** (`src/`, `components/`, `lib/`) is a Vite + React single-page app with React Router (`src/routes.tsx`). Pages load their code on first visit.
- **Sync** (`lib/sync`): the browser keeps a copy of the workspace in IndexedDB and stays in step over a WebSocket to the Durable Object. Every row carries the version at which it last changed, so a returning browser gets only what changed. Writes are named mutations that run at once against the browser's copy and again, authoritatively, in the Durable Object; a rejected one disappears from the browser and a banner says why. Changes made offline are kept and sent when the connection returns.

The same SuperQL evaluator (`lib/data/engine.ts`) and write logic (`lib/data/transaction.ts`, `lib/sync/mutators.ts`) run in the browser and in the Durable Object, so the sidebar, the API and MCP always agree.

## What is implemented

- Email one-time-code sign-in with bearer sessions (codes and session tokens are stored only as peppered HMACs). The first sign-in creates the workspace with the starter schema.
- Self-serve account deletion in Settings, confirmed by typing the account's email address. The workspace's Durable Object drops its whole database (closing any open tabs), then deleting the user row in D1 takes every session, key, grant and token with it (`on delete cascade`).
- A starter Notes, Tags, and Tasks schema with many-to-many tagging and optional task-to-note links.
- A visual schema builder with validated previews, destructive-change warnings, ten-minute plans, fingerprints, explicit rename support in the API, and stale-plan rejection. Applying a plan moves renamed values, drops deleted fields and entities, and refuses if existing records break a tightened rule (a newly required or unique field, a type change, a relation becoming has-one).
- Schema-derived entity routes with local-first live queries, optimistic CRUD, filtering, indexed sorting, pagination, typed dialogs, relation pickers, and delete confirmation. The workspace layout holds one sync client above the router, so it stays connected across navigation while each route stays an ordinary App Router page. If the server rejects a change the browser already showed, it is rolled back and a banner says why.
- Saved views over MCP: named, parameterized SuperQL queries over one entity, resolved and validated on the server. The web app does not show them.
- A Chord-derived Base UI component layer, Radix gray/blue themes, system dark mode, mobile navigation, keyboard focus, press feedback, reduced motion, and property-specific transitions.
- OAuth 2.1 discovery, dynamic public-client registration, authorization code + mandatory PKCE S256, opaque HMAC-hashed tokens, refresh rotation/family revocation, resource binding, and revocation. The consent screen validates the request before rendering and shows where approval sends the code (the redirect host, a local app, or an app scheme), since anyone can register a client under any name. An approval is remembered for the same client, https address, resource and scopes, so signing in to an app again doesn't ask again; loopback and app-scheme clients always ask, since any program on the device could pose as them. Signing out (`/oauth/revoke`) ends an app's session but keeps the approval. Settings lists connected apps, and disconnecting one there forgets the approval, revokes all its tokens and closes its open sync sockets. Pages refuse to be framed.
- Permanent, user-managed `pp_` API keys for headless MCP clients and the REST schema and record API. Keys grant full data access, are stored only as domain-separated HMAC hashes, and remain active until revoked.
- Stateless Streamable HTTP MCP at `/mcp` using `@modelcontextprotocol/server` v2 with `schema_get`, `schema_plan`, `schema_apply`, generic SuperQL `query` and `transact`, plus `views_list`, `views_run`, `views_create`, `views_update`, and `views_delete`, and `history` and `undo` (below).
- Change history with undo (`workers/api/src/workspace/history.ts`). Every write, from the app, MCP, the REST API or an SDK app, is one numbered change, kept for 30 days with who made it and every row it touched before and after (SQLite triggers record them, so no write path can skip it). Undoing a change puts its rows back as a new change, so undos can be undone; it refuses if rows were edited since, unless forced, and checks the result against the current schema. The app has a History page (with a Deleted filter as the trash) and an Undo toast after deleting a record; MCP has `history` and `undo`, and `transact` returns the change number. Schema changes are listed but not undoable.

## Building apps on Superpaper

[`@dqnamo/superpaper-react`](packages/react) lets other apps work with a person's
workspace. People sign in with their Superpaper account through OAuth, and the
app gets the same sync engine and query evaluator as the web app: instant
queries over a local copy, optimistic writes, live updates, and offline
support. [`examples/tasks`](examples/tasks) is a working example.

Apps get an OAuth access token bound to `${APP_ORIGIN}/sync` (the `resource`
parameter), which opens the sync socket and nothing else. MCP tokens can't
open it, and sync tokens can't be used for MCP. A socket needs `schema:read`
and `data:read`. Without `data:write`, every write is refused. When the token
expires (after an hour), the socket is closed with code 4401 and the SDK
reconnects with a refreshed token. The OAuth endpoints answer cross-origin
requests, since apps run the flow from their own origin. The token response
includes a `user_id` that is stable per person and app, so apps never see
account ids.

## Deploy your own

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/dqnamo/superpaper)

The button copies this repository into your GitHub account and deploys it to
your Cloudflare account: one Worker with the app, a D1 database, an R2 bucket
for backups and a Durable Object per person. It asks for one secret,
`OAUTH_TOKEN_PEPPER` (generate it with `openssl rand -base64 32`, and keep it:
changing it signs everyone out). Everything here runs on the Workers Free plan.

Sign-in is by emailed code, so finish by setting up email (free for sending to
your own, verified addresses):

1. Add a domain to Cloudflare, then onboard it under **Email Service → Email
   Sending**.
2. On the Free plan, verify the address you'll sign in with under **Email
   Service → Destination addresses**. (On the Paid plan, codes can go to
   anyone.)
3. In **Workers → superpaper-api → Settings → Variables**, add
   `EMAIL_FROM_ADDRESS`, for example `login@yourdomain.com`.

Until then, the sign-in screen shows these steps. Optionally, add a custom
domain under **Settings → Domains & Routes**; if the app is reachable at more
than one URL, set `APP_ORIGIN` to the one OAuth and MCP should use.

Pushes to your copy deploy automatically (Workers Builds), applying any new
D1 migrations first (`pnpm run deploy`).

## Local setup

You need Node 24. Everything runs locally under Wrangler; there is no database to install.

```bash
pnpm install
printf 'APP_ORIGIN=http://localhost:3000\nOAUTH_TOKEN_PEPPER=%s\nEMAIL_DEV_LOG=1\n' \
  "$(openssl rand -base64 32)" > .dev.vars
pnpm db:migrate:local
pnpm dev:api                   # the Worker on :8787 (separate terminal)
pnpm dev                       # the app on :3000; Vite forwards the Worker's paths to :8787
```

With `EMAIL_DEV_LOG=1`, sign-in codes are printed in the `pnpm dev:api` log
instead of being emailed. To try the production setup locally, `pnpm build`
and open the Worker itself on :8787, which then serves the built app too.
Deploying superpaper.app itself, and moving the data over from Postgres, is
covered in [`deploy/cloudflare/README.md`](deploy/cloudflare/README.md).

## Commands

```bash
pnpm check             # Biome formatting and linting
pnpm typecheck         # TypeScript (app)
pnpm typecheck:api     # TypeScript (Worker)
pnpm test              # unit tests
pnpm test:api          # the Worker in workerd: API, OAuth, MCP, sync, and the
                       # browser sync client against a real Durable Object
pnpm test:e2e          # Playwright desktop and mobile
pnpm build             # the web app, into dist/
pnpm deploy:api        # build the app, apply D1 migrations, deploy the Worker
MCP_ACCESS_TOKEN=... pnpm mcp:smoke # official MCP client smoke test
SMOKE_SESSION_TOKEN=... pnpm oauth:smoke # OAuth + MCP flow against APP_ORIGIN
```

`scripts/migration`, `db/migrations` and `pnpm test:integration` belong to the
earlier move from Superlayer to Postgres and only run against Postgres.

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

The OAuth smoke command is intended for deployment verification. It acts as whoever owns `SMOKE_SESSION_TOKEN` (sign in to the deployment and copy `localStorage["superpaper.session"]`), then verifies dynamic registration, PKCE, audience binding, code reuse rejection, scope enforcement, refresh rotation and reuse detection, revocation, and the complete MCP smoke flow against `APP_ORIGIN`.

## License

Superpaper is [MIT licensed](LICENSE).
