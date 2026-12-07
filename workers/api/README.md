# superpaper-api

The Superpaper backend on Cloudflare: the JSON API the web app calls, MCP,
OAuth, and the browser sync socket. Deploying and the data migration are in
[`deploy/cloudflare/README.md`](../../deploy/cloudflare/README.md).

```
src/
  index.ts              routes (/api, /mcp, /oauth, /sync, /admin; the web app is static assets)
  mcp.ts                the MCP tools, answered by the caller's Workspace
  control/              D1: sign-in codes, sessions, API keys, OAuth, account deletion
  workspace/
    workspace.ts        the Workspace Durable Object: versioned writes, RPC, sync socket
    ddl.ts              its SQLite tables and the triggers that version rows for sync
    store.ts            RecordStore / ViewStore over SQLite, change queries
    schema-plans.ts     schema plan / apply with data migration and validation
    services.ts         queries, REST records, saved views
migrations/             D1 schema
scripts/
  export-postgres.ts    copies Postgres into D1 and the Durable Objects, and checks it
test/                   workerd tests
```

Shared logic lives in `lib/` and is imported unchanged: the SuperQL engine,
`applyOperations`, schema diffing, view templates, and the sync mutators that
also run in the browser.

## How writes and sync fit together

- Every write goes through `Workspace.write`: one SQLite transaction that
  first bumps the workspace version. Triggers stamp each changed row with that
  version and leave a tombstone for each deleted one (foreign-key cascades
  included), so no write path can forget to tell the browsers.
- After a write, the object sends every connected socket the rows changed
  since the version that socket was last sent.
- Browser mutations (`lib/sync/mutators.ts`) arrive numbered per client. Each
  is applied once (the last processed id per client is stored in the same
  transaction), and a rejected one is still marked processed and reported,
  so the browser drops it.
- Sockets use the hibernation API, so an idle open tab costs nothing.

## Develop

```bash
printf 'APP_ORIGIN=http://localhost:3000\nOAUTH_TOKEN_PEPPER=%s\nEMAIL_DEV_LOG=1\n' \
  "$(openssl rand -base64 32)" > .dev.vars
pnpm exec wrangler d1 migrations apply superpaper-control --local
pnpm dev          # http://localhost:8787
pnpm test         # API, OAuth, MCP, sync, and the browser client end to end
pnpm typecheck
```
