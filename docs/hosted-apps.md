# Hosted apps (design)

Status: proposal. Nothing here is built yet.

## Summary

A person (or their AI agent) can build a small React app on their own
workspace, and Superpaper hosts it and shows it inside the web app, in an
iframe. The app reads and writes the person's records with
`@dqnamo/superpaper-react`, so it is instant, live and works offline, like the
Superpaper web app itself.

Agents build apps over MCP: they shape the data with `schema_plan` and
`schema_apply`, then send the app's source with `apps_deploy`. Superpaper
compiles it, stores it and returns a link. The agent and the app then share
the same live data: a record an agent writes over MCP shows in the app at
once, and a record the app writes is there for the next `query`.

### Decisions so far

- **Owner-only (v1).** An app belongs to one person and runs only in their
  own workspace. No sharing, no store.
- **Hosted-only.** Apps are a feature of superpaper.app. Self-hosted copies
  (the Deploy to Cloudflare button, Workers Free plan) keep working and simply
  don't show Apps. They may use paid Cloudflare products, including Workers
  for Platforms.

### Non-goals (v1)

- Sharing an app with other people, or a public app directory.
- Server-side code in apps (cron, webhooks, secrets, calling other APIs from
  a server). See [Phase 2](#phase-2-server-code-with-workers-for-platforms).
- Opening an app outside Superpaper. Apps run only inside the iframe.
- Restricting an app to some entities. In v1 an app sees the whole
  workspace, as SDK apps and MCP clients do today.

## How it fits together

```
superpaper.app (web app, superpaper-api Worker)
  /apps/:appId  ── <iframe sandbox src="https://<appId>.<APPS_DOMAIN>/v/<version>/">
       ▲   │
       │   └─ postMessage bridge: sync token, theme, errors
       │
  /mcp  apps_list · apps_get · apps_deploy · apps_delete · apps_errors
  /api/apps/:appId/token   (mints a short-lived sync token for the iframe)
  /sync                    (unchanged; the app's sync socket)

<appId>.<APPS_DOMAIN>  ── superpaper-apps Worker (new)
  looks up the app by hostname (D1) ─▶ reads files from the owner's
  Workspace Durable Object ─▶ caches by version (immutable)
```

### Why the files live in the Workspace Durable Object

An app's source and compiled files are small (capped at 1 MB) and belong to
one person, like their records. Keeping them in that person's Durable Object
(new tables, outside the history triggers) means:

- Nightly backups to R2 include apps with no extra work.
- Account deletion drops apps with everything else.
- `superpaper-api` needs no new bindings, so `wrangler.jsonc` and the Deploy
  button stay as they are.

D1 gets one small table so the apps Worker can route a hostname to its owner:

```sql
create table apps (
  id text primary key,            -- 128-bit random, base32; also the subdomain
  user_id text not null references users (id) on delete cascade,
  created_at integer not null
);
```

In the Workspace Durable Object:

```sql
create table apps (
  id text primary key,
  name text not null,
  emoji text,
  description text,
  current_version integer not null,
  created_at integer not null,
  updated_at integer not null
);
create table app_versions (
  app_id text not null,
  version integer not null,
  manifest text not null,         -- JSON, see below
  source text not null,           -- JSON: { [path]: contents }
  built text not null,            -- JSON: { [path]: contents }
  via text not null,              -- "mcp" | "web"
  created_at integer not null,
  primary key (app_id, version)
);
create table app_errors (         -- ring buffer, last 50 per app
  app_id text not null,
  version integer not null,
  at integer not null,
  message text not null,
  stack text
);
```

Old versions are kept (capped at 20 per app) so a bad deploy can be rolled
back.

## The app

### Manifest

```json
{
  "name": "Reading list",
  "emoji": "📚",
  "description": "Books I want to read, by shelf.",
  "entry": "App.tsx",
  "dependencies": { "date-fns": "4.1.0" },
  "uses": ["books", "shelves"],
  "scopes": ["schema:read", "data:read", "data:write"]
}
```

- `uses` lists the entities the app expects. `apps_deploy` checks them
  against the current schema and fails with the missing ones, so the agent
  creates them through `schema_plan` / `schema_apply` first. Schema changes
  keep a single path, with its previews and warnings.
- `scopes` are the same scopes the OAuth flow uses. Leaving out
  `data:write` makes a read-only app.

### Source and compiling

Chat agents (Claude.ai, ChatGPT) can't run a build, so `apps_deploy` takes
source files and Superpaper compiles them:

- Each `.ts`, `.tsx` and `.jsx` file is transformed to JavaScript with
  Sucrase (small and pure JS, so it runs inside the Worker). There is no
  bundling step; files stay ES modules and import each other by relative
  path.
- Superpaper writes `index.html` with an import map:
  - `react`, `react-dom`, `react/jsx-runtime` and `@dqnamo/superpaper-react`
    are first-party copies served from the apps domain at pinned versions,
    so every app has one React and an SDK that matches the server.
  - Other packages from `dependencies` resolve to
    `https://esm.sh/<name>@<version>?deps=react@<pinned>`. Versions must be
    exact.
- A theme stylesheet (`/_superpaper/theme.css`: Inter, Radix gray and blue
  variables, light and dark) is linked so apps can look native. Tailwind
  through `@tailwindcss/browser` is allowed but slower to start; see open
  questions.
- Limits: 50 files, 1 MB of source, text files only (images as data URLs or
  inline SVG).

Compile errors come back from `apps_deploy` with file, line and column, so
the agent can fix them and deploy again.

### Serving

The `superpaper-apps` Worker answers `*.<APPS_DOMAIN>`:

1. Read `<appId>` from the hostname and find `user_id` in D1.
2. Read the file for `/v/<version>/<path>` from that person's Workspace
   Durable Object (RPC through a cross-script binding to `Workspace`).
3. Cache it with the Cache API. Versioned paths never change, so they are
   cached for good and the Durable Object is hit once per file per version.

Headers on every response:

```
Content-Security-Policy: frame-ancestors https://superpaper.app;
  default-src 'self'; script-src 'self' https://esm.sh;
  connect-src 'self' <sync origin, wss://api.superpaper.app> https://esm.sh;
  style-src 'self' 'unsafe-inline'; img-src 'self' data: https:
Cross-Origin-Resource-Policy: same-site
```

`frame-ancestors` means an app only renders inside Superpaper.
`connect-src` keeps apps to their own sync socket in v1; calling other APIs
from the browser is an open question.

Superpaper's own `_headers` (`frame-ancestors 'none'`) doesn't change:
Superpaper frames apps, never the other way round.

## Security

Apps are code Superpaper didn't write, made by an agent, so the design
assumes an app can be buggy or hostile and limits what it can reach.

- **Separate site.** `APPS_DOMAIN` is a different registrable domain from
  `superpaper.app` (for example `superpaper.site`), so an app can't read
  Superpaper's storage, its session token, or set cookies for it. Each app
  has its own subdomain, so apps can't read each other's IndexedDB either.
  Add `APPS_DOMAIN` to the Public Suffix List before sharing ships.
- **Sandboxed iframe.**
  `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"`.
  `allow-same-origin` here is the app's own origin (it needs IndexedDB for
  the local copy); with a separate site it doesn't give access to the
  parent. No `allow-top-navigation`.
- **No refresh tokens in apps.** The iframe only ever holds an access token
  for `/sync` that expires within the hour. Superpaper mints them and can
  stop at any time.
- **Unguessable hostnames.** App files are served to anyone with the URL.
  The id is 128 bits, and files hold code, not data: records come only over
  the sync socket with a token. Agents should not put personal data into
  source; `apps_deploy`'s description says so.
- **The agent already has full access.** An app deployed over MCP can't do
  more than the agent that deployed it. Still, the first time the person
  opens an app, or a new version asks for more scopes, Superpaper shows what
  it can do (read, write, change the schema) and asks once.
- **Attribution.** App writes are recorded in history as the app ("📚
  Reading list"), so they can be found and undone.

## Signing in inside the iframe

The SDK's OAuth redirect doesn't suit an iframe, and the person is already
signed in to Superpaper. So the host hands the app its token.

1. The host page calls `POST /api/apps/:appId/token` with its session. The
   Worker checks the app belongs to the person and inserts an
   `oauth_access_tokens` row: `client_id = "app:<appId>"`, the manifest's
   scopes, `resource = <APP_ORIGIN>/sync`, one hour. The response includes
   the usual pairwise `user_id`.
2. The host sends it to the iframe with
   `iframe.contentWindow.postMessage(msg, appOrigin)`.
3. The app's SDK uses it to open the sync socket. When the socket closes
   with 4401, or the token is near expiry, the SDK asks the host for a new
   one.

### Bridge protocol (version 1)

Both sides check `event.origin` (and the host checks `event.source` is its
iframe). The app knows Superpaper's origin from the generated
`index.html`.

| Direction  | Message                                                    |
| ---------- | ---------------------------------------------------------- |
| app → host | `{ type: "superpaper:ready", protocol: 1 }`                |
| host → app | `{ type: "superpaper:init", token, expiresAt, userId, scopes, syncUrl, theme }` |
| app → host | `{ type: "superpaper:token" }` (asks for a fresh token)     |
| host → app | `{ type: "superpaper:token", token, expiresAt }`            |
| host → app | `{ type: "superpaper:theme", theme: "light" \| "dark" }`     |
| app → host | `{ type: "superpaper:error", message, stack }`              |
| app → host | `{ type: "superpaper:route", path }` (keeps the host URL in step for deep links) |

### SDK change

`init()` gets an embedded mode, chosen automatically when the generated
`index.html` sets `<meta name="superpaper-host" content="https://superpaper.app">`:

```ts
const db = init({ appName: "Reading list" }); // same code as today
```

In embedded mode `useAuth()` reports `signed-in` once `superpaper:init`
arrives, `getToken()` asks the host instead of refreshing, and `signIn` /
`signOut` do nothing. App code is the same as a standalone SDK app, so
`examples/tasks` could be deployed as a hosted app unchanged.

## MCP tools

| Tool          | Input                                                   | Returns |
| ------------- | ------------------------------------------------------- | ------- |
| `apps_list`   | none                                                    | id, name, emoji, version, updated, link |
| `apps_get`    | `appId`, optional `version`                             | manifest and source files |
| `apps_deploy` | optional `appId` (omit to create), `manifest`, `files`  | version, link, or compile and schema errors |
| `apps_rollback` | `appId`, `version`                                    | the new current version |
| `apps_delete` | `appId`                                                 | ok |
| `apps_errors` | `appId`, optional `since`                               | recent runtime errors from the iframe |

`apps_errors` matters because the agent can't see the iframe: it deploys,
asks the person to open the app, then reads what broke. The host sends each
`superpaper:error` to `POST /api/apps/:appId/errors`.

The link points at Superpaper, not the apps domain:
`https://superpaper.app/apps/<appId>`.

A typical agent loop:

1. `schema_get` to see what exists.
2. `schema_plan` / `schema_apply` to add `books` and `shelves`.
3. `apps_deploy` with the manifest and `App.tsx`; fix compile errors and
   deploy again.
4. Tell the person the link. If they report a problem, `apps_errors`,
   `apps_get`, edit, `apps_deploy`.

The REST API gets matching routes (`/api/apps`, with a `pp_` key) for agents
with a shell, and a later `superpaper apps deploy ./dist` command can upload
prebuilt Vite output instead of source.

## The web app

- **Sidebar:** an Apps section under the entities, one row per app (emoji
  and name), shown only when `APPS_DOMAIN` is set.
- **`/apps/:appId`:** a full-height iframe with a slim header: name, a
  version menu (switch back to an earlier one), "Copy prompt to edit" (a
  ready-made message for the agent naming the app id), and Delete.
- **First open:** a small sheet with what the app can do, and Allow.
- **Settings → Apps:** the list, with delete.

Apps are hidden on self-hosted copies: the web app learns from
`GET /api/session` whether `APPS_DOMAIN` is configured, and the MCP tools
aren't registered without it.

## Rollout

### Phase 1: owner-only apps

1. D1 migration (`apps`) and Workspace tables; Workspace RPC to read and
   write app files.
2. `superpaper-apps` Worker (`workers/apps`, its own `wrangler.jsonc`,
   deployed only for superpaper.app) and the `APPS_DOMAIN` wildcard route.
3. The compiler (Sucrase, import map, `index.html`) with tests.
4. Token and error routes; MCP tools; REST routes.
5. SDK embedded mode; host page, bridge and sidebar.
6. End-to-end test: deploy `examples/tasks` as a hosted app over MCP, open
   it, write a task, read it back with `query`.

### Phase 2: server code with Workers for Platforms

When apps need server code (scheduled jobs, webhooks, secrets, fetching
other APIs), each app becomes a user Worker in a Workers for Platforms
dispatch namespace, with its static files as that Worker's assets.
`superpaper-apps` turns into the dispatch Worker: it still routes by
hostname, but calls `env.DISPATCHER.get("app-<appId>").fetch(request)`
instead of reading files. App URLs, the bridge and the MCP tools stay the
same; `apps_deploy` gains a `worker.ts` entry. Server code would reach the
workspace through a service binding with the app's own token, never with
direct Durable Object access.

### Later

Per-app data limits (the sync socket filtering to `uses`), sharing an app
with another person (installing it into their workspace with their own
consent), and a directory.

## Open questions

1. **`APPS_DOMAIN`:** which domain (for example `superpaper.site`)?
2. **Packages:** use esm.sh directly, or proxy and pin packages through the
   apps Worker so apps don't depend on a third party at run time?
3. **Styling:** ship a small Superpaper component kit and the theme
   stylesheet only, or also allow Tailwind in the browser?
4. **Outside APIs:** may apps call other APIs from the browser (open
   `connect-src`), or wait for Phase 2's server code?
5. **Limits:** how many apps per person, and is this a paid feature?
