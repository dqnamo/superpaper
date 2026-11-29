# superpaper-workspace (spike)

A spike of Superpaper's data layer on Cloudflare primitives: **one SQLite-backed
Durable Object per person** holding their schema, records, links and views,
and **D1** for the shared tables. MCP `schema_get`, `query` and `transact`
run against it, using the same `lib/data/engine.ts` and
`lib/data/transaction.ts` as the Next.js app.

It sits beside the app and changes nothing about production.

```
MCP client ──▶ Worker (/mcp) ──verify pp_ key──▶ D1 api_keys
                    │
                    └──RPC──▶ Workspace DO (named by user id)
                                 SQLite: workspace_schema, records,
                                         record_links, views
```

## What it shows

- **The shared code runs unchanged on Workers.** `normalizeDataQuery`,
  `evaluateQuery`, `prepareDataTransaction` and `applyOperations` are imported
  from `lib/` with no forks. The only new data code is `src/sqlite-store.ts`,
  a `RecordStore` over the object's SQLite (the Postgres counterpart is
  `zeroRecordStore` in `lib/zero/mutators.ts`).
- **Same transaction semantics.** The `applyOperations` tests in
  `lib/data/transaction.test.ts` now live in `lib/data/record-store.contract.ts`
  and run against both the in-memory store and this SQLite store (the SQLite
  run uses `storage.transaction()`, as `Workspace.transact` does), including
  every rollback case.
- **No per-user lock needed.** A Durable Object handles one event at a time
  and the transaction never waits on outside I/O, so it replaces
  `pg_advisory_xact_lock`. Isolation is structural: there is no `user_id`
  column, and another person's record ids simply don't exist in your database.
- **Existing API keys work.** Keys are checked against D1 with the same
  peppered HMAC as `lib/server/api-key-store.ts`, so copying `api_keys` rows
  over (and reusing `OAUTH_TOKEN_PEPPER`) is enough.
- **Real data copies over exactly.** `scripts/export-workspace.ts` reads
  workspaces from Postgres, loads them, and checks row counts, the schema
  fingerprint and a SHA-256 digest of every record and link.

## Results (local, 2026-11-28)

Against a local Postgres seeded with two workspaces (4,540 records and 7,350
links; 115 and 122), running under `wrangler dev`:

- Export of both workspaces: about 2 s, counts, fingerprints and digests all
  match. The larger workspace is 5.3 MB of SQLite.
- Five SuperQL queries (nested relations, filters with `or`/`$like`/
  `$isNull`, ordering, offset pagination) through MCP on the Worker return
  the same JSON values as the Postgres path in
  `lib/server/data-service.ts`. Latency under local `wrangler dev` was
  150–350 ms per call, which says nothing about production.
- A duplicate unique value is rejected and rolls back the whole transaction.

## Not in the spike

- **Browser sync.** The UI still needs Zero. Replacing it means a sync
  protocol over the object's WebSocket (snapshot + versioned changes, the
  shared mutators applied optimistically and rebased). That is the big piece.
- OAuth access/refresh tokens, `schema_plan`/`schema_apply`, the `views_*`
  tools, the REST routes, sessions, sign-in and account deletion. Each is a
  straight port onto D1 or the object; none of it is risky.
- Cross-user queries. There are none today; admin reporting would need an
  export (R2 or Analytics Engine).

## Run it

```bash
pnpm install                       # from the repo root
cd workers/workspace
pnpm test                          # workerd tests: store suite + MCP end-to-end
pnpm typecheck
```

Locally against a Postgres copy:

```bash
printf 'OAUTH_TOKEN_PEPPER=<same as the app>\nADMIN_SECRET=dev\n' > .dev.vars
pnpm exec wrangler d1 migrations apply superpaper-control --local
pnpm dev                           # http://localhost:8787

DATABASE_URL=postgres://… WORKSPACE_URL=http://localhost:8787 ADMIN_SECRET=dev \
  pnpm export --all                # or user ids / emails
```

Then point an MCP client at `http://localhost:8787/mcp` with one of the
person's existing `pp_` keys.

Deploying needs a real D1 database id in `wrangler.jsonc` and the
`OAUTH_TOKEN_PEPPER` and `ADMIN_SECRET` secrets
(`wrangler secret put …`).
