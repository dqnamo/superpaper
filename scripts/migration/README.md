# Superlayer → Postgres migration

These are one-off scripts that move Superpaper's data out of Superlayer and into the Postgres schema in `db/migrations`.

| File | What it does |
| --- | --- |
| `export-superlayer.ts` | Reads the control app and every user's data app and writes JSON files. It only reads from Superlayer. |
| `import-postgres.ts` | Loads those files into Postgres, then checks that every importable row is there. You can run it more than once safely. |

Both scripts run with plain Node 24 (`node file.ts`; Node strips the TypeScript types). `@superlayer/admin` and `@superlayer/platform` must still be installed, so run `pnpm install` first.

## What carries over

| Superlayer | Postgres | Notes |
| --- | --- | --- |
| `$users` | `users` | Keeps the Superlayer user id. Users whose tenant is `deleting` are left out. |
| user schema (platform API) | `user_schemas` | Stored as a `SchemaSpec`. The fingerprint is computed the same way as `lib/schema/fingerprint.ts`. |
| user entities | `records` | Keeps record ids. Only fields declared in the schema are kept. Dates become ISO-8601 strings. |
| links | `record_links` | Uses the schema's link names. `id = linkRowId(link, sourceId, targetId)`. |
| `_views` | `views` | Legacy filter-builder views are converted with the same logic as `legacyViewQuery`. |
| `apiKeys`, `oauthClients`, `oauthGrants`, `oauthAccessTokens`, `oauthRefreshTokens` | the matching tables | Copied as they are. Rows belonging to users who aren't migrated are skipped. |

What does **not** carry over:

- **Sign-in sessions.** Everyone signs in again with an email code.
- Ephemeral rows: `schemaPlans`, `oauthCodes`, `oauthCodeUses`, `oauthRefreshUses`, `dataAppClaims`.

**API keys and MCP OAuth connections keep working** as long as the new deployment uses the same `OAUTH_TOKEN_PEPPER`, because only peppered hashes are stored. It must also use the same `APP_ORIGIN`, because OAuth tokens are bound to the `${APP_ORIGIN}/mcp` resource.

Users whose data app never became `ready` (`provisioning`, `error`, or no data app) still get their account, API keys and OAuth rows. They get no `user_schemas` row and no records. The export summary lists them.

## Runbook

Rehearse the whole sequence against a scratch Postgres database before the real run.

### 1. Freeze writes

Every write path to Superlayer has to stop before you export:

- Deploy the old app with a maintenance page, or scale it to zero. This stops the web UI, `/mcp`, the OAuth endpoints and API-key requests.
- Browsers write **directly** to their data apps with Superlayer user tokens, so an open tab (or one with queued offline writes) can still change data after the server is down. If that matters, push read-only permissions to the data apps before exporting. These scripts don't do that, because the exporter never writes to Superlayer. Otherwise, announce a maintenance window and accept that a stray late edit can be lost.

### 2. Export

```bash
node --env-file=.env.local scripts/migration/export-superlayer.ts --out ./superlayer-export
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPERLAYER_APP_ID` | Control app |
| `SUPERLAYER_APP_ADMIN_TOKEN` | Control app |
| `SUPERLAYER_PLATFORM_TOKEN` | Reads each data app's schema |
| `DATA_APP_ENCRYPTION_KEY` | Decrypts each data app's admin token |
| `SUPERLAYER_API_URI` | Optional. Overrides the API host. |

Options:

- `--user <id>` (repeatable) exports only those users. Use it to retry failures.
- `--page-size <n>` sets the page size (default 500). Every query is paginated.

The script prints the number of entities, records, links and views for each user, then the skipped tenants and any failures. **A user whose export fails is left out of `control.json`**, so the importer never creates an account without its data. The script exits 1 if this happens. Fix the cause, re-export that user with `--user <id>` into a separate directory, and merge the results:

- copy the new `users/<id>.json` into the main export;
- add the user's entry from the new `control.json` `users` array to the main one;
- add their credential rows from the new `control.json` as well.

`superlayer-export/` contains emails, every user's data, and API-key and OAuth token hashes. It does not contain Superlayer admin tokens. Keep it somewhere private and delete it once the migration is signed off.

### 3. Create the database

```bash
DATABASE_URL=postgres://… node scripts/migrate.mjs
```

### 4. Import

```bash
DATABASE_URL=postgres://… node scripts/migration/import-postgres.ts --in ./superlayer-export
```

`DATABASE_URL_DIRECT` takes precedence if it is set. Use a direct, non-pooled connection.

How the import runs:

- Each user (account, schema, records, links, views) is imported in its own transaction. OAuth clients and the credential tables are imported together in one final transaction.
- Every insert is `on conflict do nothing`. Re-running fills in whatever is missing and never overwrites existing rows. To redo one user from scratch, run `delete from users where id = '…'` (everything cascades), then re-run the import.
- Record data is checked against the user's schema:
  - fields not in the schema are dropped;
  - date fields are normalized to ISO-8601;
  - values of the wrong type are kept and reported;
  - records of entities that no longer exist are skipped;
  - links whose two records aren't both in the export are skipped.
- Warnings are grouped and counted per user. Read them.

### 5. Verify

The import ends with a verification table, and you can run it again on its own:

```bash
DATABASE_URL=postgres://… node scripts/migration/import-postgres.ts --in ./superlayer-export --verify-only
```

For each user, the records, links and views columns read `exported→importable→in database`. "Importable" is what is left after validation. For each control table, the summary shows exported, importable and present counts. The script exits 1 if any user failed or any importable row is missing.

Spot-check a few accounts in the new app before cutting over.

### 6. Cut over

1. Deploy the Postgres version with the **same** `OAUTH_TOKEN_PEPPER` and `APP_ORIGIN` as the Superlayer deployment.
2. Point traffic at it and lift the maintenance page.
3. Tell users they need to sign in again. Their API keys and connected MCP clients keep working.

Keep the Superlayer apps, untouched, until the shutdown date. The export never wrote to them, so rolling back means pointing traffic at the old deployment and lifting the freeze.

## Things to know

- **Link names come from Superlayer's schema.** The platform API names each link `<forwardEntity><ForwardLabel>`. That is what `superlayerSchemaToSpec` already returned to the app, so existing users get the starter link `taskNote` as `tasksNote`. Code must not hard-code starter link names.
- **`created_at`.** Superlayer's `serverCreatedAt` can't be read through the admin query API. A record's `created_at` and `updated_at` therefore come from its own `createdAt`/`updatedAt` fields when it has them. Otherwise the import time is used. Saved views use their stored timestamps.
- **Cardinality.** Has-one links are copied as stored. If a has-one side has more than one link, the import warns but doesn't drop anything.
- **Untested against live Superlayer.** The exporter was only exercised against a local mock of the admin and platform HTTP APIs. Do a rehearsal export against production (it's read-only) and check the counts before the real run.

## Exporting without the deployment's secrets

Vercel "sensitive" variables can't be read back, so the Superlayer secrets in
the old deployment may be unrecoverable. Superlayer keeps everything the
exporter needs in its own database instead: `app_admin_tokens` holds each
app's admin token, and `attrs` describes each app's schema. Build an access
file from those and pass it with `--access`:

```json
{
  "controlAppId": "<control app id>",
  "controlAdminToken": "<token from app_admin_tokens>",
  "apps": {
    "<data app id>": { "adminToken": "<token>", "schema": { "entities": [], "links": [] } }
  }
}
```

```bash
node scripts/migration/export-superlayer.ts --access ./superlayer-access.json --out ./superlayer-export
```

Schema from `attrs` (skip `deletion_marked_at` rows, `$` entities, `_views`
and each entity's `id` attribute): `value_type = 'blob'` rows are fields
(`checked_data_type`, else `metadata.derivedType.type`, else `json`;
`optional = not is_required`); `value_type = 'ref'` rows are links from
`etype.label` (`cardinality`) to `reverse_etype.reverse_label` (`one` when
`is_unique`), named `<etype><Label>`. The access file holds admin tokens, so
keep it private and delete it after the migration.
