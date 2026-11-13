#!/usr/bin/env node
/**
 * One-off export of everything Superpaper keeps in Superlayer, as JSON files
 * that scripts/migration/import-postgres.ts loads into Postgres.
 *
 *   node --env-file=.env.local scripts/migration/export-superlayer.ts \
 *     --out ./superlayer-export [--user <userId> ...] [--page-size 500]
 *
 * Environment (read from the process; `--env-file` is the easiest way):
 *   NEXT_PUBLIC_SUPERLAYER_APP_ID  control app id
 *   SUPERLAYER_APP_ADMIN_TOKEN     control app admin token
 *   SUPERLAYER_PLATFORM_TOKEN      platform token (reads each data app's schema)
 *   DATA_APP_ENCRYPTION_KEY        decrypts each data app's admin token
 *   SUPERLAYER_API_URI             optional, overrides https://api.superlayer.dev
 *
 * Or pass `--access <file>` instead of the four secrets: a JSON file of
 *   { controlAppId, controlAdminToken,
 *     apps: { [appId]: { adminToken, schema: SchemaSpec } } }
 * read from Superlayer's own database (app_admin_tokens, attrs). Use this when
 * the deployment's secrets are write-only, e.g. Vercel "sensitive" variables.
 *
 * Writes:
 *   <out>/control.json         users, API keys, OAuth clients/grants/tokens
 *   <out>/users/<userId>.json  one per user with a ready data app: schema,
 *                              records, links and saved views
 *
 * Read-only: only queries and schema reads are sent to Superlayer. Values are
 * exported as Superlayer returns them; the importer validates and normalizes.
 *
 * Plain Node runs this file (type stripping), so it only uses erasable
 * TypeScript and copies the little app logic it needs instead of importing it.
 */
import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { init } from "@superlayer/admin";
import { PlatformApi } from "@superlayer/platform";

// ---------------------------------------------------------------------------
// Types shared with import-postgres.ts (kept in sync by hand)
// ---------------------------------------------------------------------------

type FieldType = "string" | "number" | "boolean" | "date" | "json";
type FieldSpec = {
  name: string;
  type: FieldType;
  optional: boolean;
  indexed: boolean;
  unique: boolean;
};
type EntitySpec = { name: string; fields: FieldSpec[] };
type LinkSideSpec = {
  entity: string;
  label: string;
  has: "one" | "many";
  required?: boolean;
  onDelete?: "cascade";
};
type LinkSpec = { name: string; forward: LinkSideSpec; reverse: LinkSideSpec };
type SchemaSpec = { entities: EntitySpec[]; links: LinkSpec[] };

type Row = Record<string, unknown> & { id: string };

type ExportedRecord = {
  id: string;
  entity: string;
  data: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
};
type ExportedLink = { link: string; sourceId: string; targetId: string };

type ControlExport = {
  formatVersion: 1;
  exportedAt: string;
  controlAppId: string;
  users: { id: string; email: string; tenantStatus: string }[];
  apiKeys: Row[];
  oauthClients: Row[];
  oauthGrants: Row[];
  oauthAccessTokens: Row[];
  oauthRefreshTokens: Row[];
  skippedTenants: SkippedTenant[];
};
type UserExport = {
  formatVersion: 1;
  exportedAt: string;
  userId: string;
  email: string;
  appId: string;
  schema: SchemaSpec;
  records: ExportedRecord[];
  links: ExportedLink[];
  views: Row[];
};
type SkippedTenant = {
  userId: string;
  email?: string;
  status: string;
  reason: string;
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const VIEWS_ENTITY = "_views";

const { values: args } = parseArgs({
  options: {
    out: { type: "string", default: "./superlayer-export" },
    user: { type: "string", multiple: true },
    "page-size": { type: "string", default: "500" },
    access: { type: "string" },
  },
});

type AccessFile = {
  controlAppId: string;
  controlAdminToken: string;
  apps: Record<string, { adminToken: string; schema: SchemaSpec }>;
};
const access: AccessFile | undefined = args.access
  ? JSON.parse(readFileSync(String(args.access), "utf8"))
  : undefined;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing environment variable ${name}.`);
    process.exit(1);
  }
  return value;
}

const controlAppId =
  access?.controlAppId ?? requireEnv("NEXT_PUBLIC_SUPERLAYER_APP_ID");
const controlAdminToken =
  access?.controlAdminToken ?? requireEnv("SUPERLAYER_APP_ADMIN_TOKEN");
const platformToken = access ? "" : requireEnv("SUPERLAYER_PLATFORM_TOKEN");
const encryptionKey = access ? "" : requireEnv("DATA_APP_ENCRYPTION_KEY");
const apiURI = process.env.SUPERLAYER_API_URI?.trim() || undefined;
const pageSize = Number(args["page-size"]);
if (!Number.isInteger(pageSize) || pageSize < 1) {
  console.error("--page-size must be a positive integer.");
  process.exit(1);
}
const outDir = path.resolve(String(args.out));
const onlyUsers = args.user ? new Set(args.user) : undefined;

// ---------------------------------------------------------------------------
// Copied from lib/security/crypto.ts
// ---------------------------------------------------------------------------

function decryptSecret(value: string, encodedKey: string): string {
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32) {
    throw new Error(
      "DATA_APP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.",
    );
  }
  const [version, iv, tag, ciphertext] = value.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext) {
    throw new Error("Invalid encrypted secret.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

// ---------------------------------------------------------------------------
// Copied from lib/schema/spec.ts and lib/schema/compiler.ts
// ---------------------------------------------------------------------------

function isSystemEntity(name: string): boolean {
  return name.startsWith("$") || name === VIEWS_ENTITY;
}

function normalizeSchemaSpec(schema: SchemaSpec): SchemaSpec {
  return {
    entities: schema.entities
      .map((entity) => ({
        ...entity,
        fields: [...entity.fields].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    links: [...schema.links].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

type RuntimeAttr = {
  valueType?: string;
  required?: boolean;
  isIndexed?: boolean;
  config?: { indexed?: boolean; unique?: boolean };
  metadata?: { derivedType?: { type?: string } };
};
type RuntimeLinkSide = {
  on: string;
  label: string;
  has: "one" | "many";
  required?: boolean;
  onDelete?: "cascade";
};
type RuntimeSchema = {
  entities: Record<string, { attrs: Record<string, RuntimeAttr> }>;
  links: Record<string, { forward: RuntimeLinkSide; reverse: RuntimeLinkSide }>;
};

function superlayerSchemaToSpec(schema: RuntimeSchema): SchemaSpec {
  const entities = Object.entries(schema.entities)
    .filter(([name]) => !isSystemEntity(name))
    .map(([name, entity]) => ({
      name,
      fields: Object.entries(entity.attrs).map(([fieldName, attr]) => {
        const candidate =
          attr.metadata?.derivedType?.type ?? attr.valueType ?? "json";
        const type: FieldType =
          candidate === "string" ||
          candidate === "number" ||
          candidate === "boolean" ||
          candidate === "date"
            ? candidate
            : "json";
        return {
          name: fieldName,
          type,
          optional: attr.required === false,
          indexed: attr.config?.indexed === true || attr.isIndexed === true,
          unique: attr.config?.unique === true,
        };
      }),
    }));
  const links = Object.entries(schema.links)
    .filter(
      ([name, link]) =>
        !name.startsWith("$") &&
        !isSystemEntity(link.forward.on) &&
        !isSystemEntity(link.reverse.on),
    )
    .map(([name, link]) => ({
      name,
      forward: {
        entity: link.forward.on,
        label: link.forward.label,
        has: link.forward.has,
        required: link.forward.required,
        onDelete: link.forward.onDelete,
      },
      reverse: {
        entity: link.reverse.on,
        label: link.reverse.label,
        has: link.reverse.has,
        required: link.reverse.required,
        onDelete: link.reverse.onDelete,
      },
    }));
  return normalizeSchemaSpec({ entities, links });
}

// ---------------------------------------------------------------------------
// Superlayer access (read-only)
// ---------------------------------------------------------------------------

/** The only admin SDK call this script makes. */
type QueryFn = (query: Record<string, unknown>) => Promise<unknown>;

function adminQuery(appId: string, adminToken: string): QueryFn {
  // No schema is passed, so results are returned exactly as stored: links
  // come back as arrays and dates as whatever value was written.
  const db = init({ appId, adminToken, ...(apiURI ? { apiURI } : {}) });
  return (query) => db.query(query as never);
}

async function withRetry<T>(label: string, run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const status = (error as { status?: number }).status;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || attempt >= 4) throw error;
      const delay = 500 * 2 ** attempt;
      console.warn(
        `  ${label} failed (${status ?? describe(error)}), retrying in ${delay}ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Every row of one top-level namespace, page by page, in a stable order.
 *
 * Offset pagination is safe because writes are frozen during the export.
 * The loop only stops on an empty page, so a server-side cap on page size
 * smaller than `pageSize` cannot truncate the result.
 */
async function queryAll(
  query: QueryFn,
  namespace: string,
  subqueries: Record<string, unknown> = {},
): Promise<Row[]> {
  const rows = new Map<string, Row>();
  for (let offset = 0; ; ) {
    const result = (await withRetry(`${namespace} @${offset}`, () =>
      query({
        [namespace]: {
          $: { limit: pageSize, offset, order: { serverCreatedAt: "asc" } },
          ...subqueries,
        },
      }),
    )) as Record<string, unknown>;
    const page = result[namespace];
    if (!Array.isArray(page)) {
      throw new Error(`Unexpected response for ${namespace}: no row array.`);
    }
    if (page.length === 0) break;
    for (const row of page as Row[]) {
      if (typeof row?.id === "string") rows.set(row.id, row);
    }
    offset += page.length;
  }
  return [...rows.values()];
}

/** Linked ids from a nested link result, which may be an array or object. */
function linkedIds(value: unknown): string[] {
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return items
    .map((item) => (item as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === "string");
}

function isoDate(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return;
  const date =
    typeof value === "number"
      ? new Date(value)
      : typeof value === "string" && /^\d+$/.test(value)
        ? new Date(Number(value))
        : new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

async function exportControl() {
  const query = adminQuery(controlAppId, controlAdminToken);
  console.log("Reading control app…");
  const [
    users,
    dataApps,
    apiKeys,
    oauthClients,
    oauthGrants,
    oauthAccessTokens,
    oauthRefreshTokens,
  ] = [
    await queryAll(query, "$users"),
    await queryAll(query, "dataApps"),
    await queryAll(query, "apiKeys"),
    await queryAll(query, "oauthClients"),
    await queryAll(query, "oauthGrants"),
    await queryAll(query, "oauthAccessTokens"),
    await queryAll(query, "oauthRefreshTokens"),
  ];
  return {
    users,
    dataApps,
    apiKeys,
    oauthClients,
    oauthGrants,
    oauthAccessTokens,
    oauthRefreshTokens,
  };
}

async function exportUser(
  user: { id: string; email: string },
  dataApp: Row,
): Promise<UserExport> {
  const appId = String(dataApp.appId);
  let adminToken: string;
  let schema: SchemaSpec;
  if (access) {
    const entry = access.apps[appId];
    if (!entry) throw new Error(`--access has no entry for data app ${appId}.`);
    adminToken = entry.adminToken;
    schema = normalizeSchemaSpec(entry.schema);
  } else {
    adminToken = decryptSecret(
      String(dataApp.encryptedAdminToken),
      encryptionKey,
    );
    const platform = new PlatformApi({
      auth: { token: platformToken },
      ...(apiURI ? { apiURI } : {}),
    });
    const { schema: runtimeSchema } = await withRetry(`schema ${appId}`, () =>
      platform.getSchema(appId),
    );
    schema = superlayerSchemaToSpec(runtimeSchema as unknown as RuntimeSchema);
  }
  const query = adminQuery(appId, adminToken);

  const records: ExportedRecord[] = [];
  const links: ExportedLink[] = [];
  for (const entity of schema.entities) {
    // Links are read from their forward side only, so each appears once.
    const forwardLinks = schema.links.filter(
      (link) => link.forward.entity === entity.name,
    );
    const labels = new Set(forwardLinks.map((link) => link.forward.label));
    const subqueries = Object.fromEntries(
      forwardLinks.map((link) => [
        link.forward.label,
        { $: { fields: ["id"] } },
      ]),
    );
    const rows = await queryAll(query, entity.name, subqueries);
    for (const row of rows) {
      const data: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        if (key === "id" || labels.has(key)) continue;
        data[key] = value;
      }
      records.push({
        id: row.id,
        entity: entity.name,
        data,
        createdAt: isoDate(data.createdAt),
        updatedAt: isoDate(data.updatedAt),
      });
      for (const link of forwardLinks) {
        for (const targetId of linkedIds(row[link.forward.label])) {
          links.push({ link: link.name, sourceId: row.id, targetId });
        }
      }
    }
  }

  // A data app without the views entity simply returns no rows.
  const views = await queryAll(query, VIEWS_ENTITY);

  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    userId: user.id,
    email: user.email,
    appId,
    schema,
    records,
    links,
    views,
  };
}

function isReady(dataApp: Row): boolean {
  return (
    dataApp.status === "ready" &&
    typeof dataApp.appId === "string" &&
    typeof dataApp.encryptedAdminToken === "string"
  );
}

async function main() {
  const startedAt = new Date().toISOString();
  const control = await exportControl();
  const dataAppByUser = new Map<string, Row>();
  for (const app of control.dataApps) {
    if (typeof app.userId === "string") dataAppByUser.set(app.userId, app);
  }

  const skippedTenants: SkippedTenant[] = [];
  const exportUsers: ControlExport["users"] = [];
  for (const user of control.users) {
    if (onlyUsers && !onlyUsers.has(user.id)) continue;
    const email = typeof user.email === "string" ? user.email : undefined;
    const status = String(dataAppByUser.get(user.id)?.status ?? "none");
    if (!email) {
      skippedTenants.push({
        userId: user.id,
        status,
        reason: "user has no email; not migrated",
      });
      continue;
    }
    if (status === "deleting") {
      // The person asked for their account to be deleted. Do not resurrect it.
      skippedTenants.push({
        userId: user.id,
        email,
        status,
        reason: "account deletion in progress; not migrated",
      });
      continue;
    }
    exportUsers.push({ id: user.id, email, tenantStatus: status });
  }

  await mkdir(path.join(outDir, "users"), { recursive: true });

  const summary: {
    userId: string;
    email: string;
    entities: number;
    records: number;
    links: number;
    views: number;
  }[] = [];
  const failures: { userId: string; error: string }[] = [];

  for (const user of exportUsers) {
    const dataApp = dataAppByUser.get(user.id);
    if (!dataApp || !isReady(dataApp)) {
      skippedTenants.push({
        userId: user.id,
        email: user.email,
        status: user.tenantStatus,
        reason:
          "data app not ready; account and credentials migrated, no workspace",
      });
      continue;
    }
    console.log(`Exporting ${user.email} (${user.id})…`);
    try {
      const exported = await exportUser(user, dataApp);
      await writeFile(
        path.join(outDir, "users", `${user.id}.json`),
        `${JSON.stringify(exported, null, 2)}\n`,
      );
      summary.push({
        userId: user.id,
        email: user.email,
        entities: exported.schema.entities.length,
        records: exported.records.length,
        links: exported.links.length,
        views: exported.views.length,
      });
    } catch (error) {
      failures.push({ userId: user.id, error: describe(error) });
      console.error(`  FAILED: ${describe(error)}`);
    }
  }

  // A user whose workspace could not be exported is left out entirely, so
  // the importer never creates an account without its data. Re-run the
  // export (optionally with --user) once the cause is fixed.
  const failedIds = new Set(failures.map((failure) => failure.userId));
  const migratedUsers = exportUsers.filter((user) => !failedIds.has(user.id));
  const migratedIds = new Set(migratedUsers.map((user) => user.id));
  const owned = (rows: Row[]) =>
    rows.filter(
      (row) => typeof row.userId === "string" && migratedIds.has(row.userId),
    );
  const controlExport: ControlExport = {
    formatVersion: 1,
    exportedAt: startedAt,
    controlAppId,
    users: migratedUsers,
    apiKeys: owned(control.apiKeys),
    oauthClients: control.oauthClients,
    oauthGrants: owned(control.oauthGrants),
    oauthAccessTokens: owned(control.oauthAccessTokens),
    oauthRefreshTokens: owned(control.oauthRefreshTokens),
    skippedTenants,
  };
  await writeFile(
    path.join(outDir, "control.json"),
    `${JSON.stringify(controlExport, null, 2)}\n`,
  );

  console.log(`\nExport written to ${outDir}`);
  console.log(
    `Control: ${controlExport.users.length} users, ${controlExport.apiKeys.length} API keys, ` +
      `${controlExport.oauthClients.length} OAuth clients, ${controlExport.oauthGrants.length} grants, ` +
      `${controlExport.oauthAccessTokens.length} access tokens, ` +
      `${controlExport.oauthRefreshTokens.length} refresh tokens`,
  );
  const dropped =
    control.apiKeys.length -
    controlExport.apiKeys.length +
    control.oauthGrants.length -
    controlExport.oauthGrants.length +
    control.oauthAccessTokens.length -
    controlExport.oauthAccessTokens.length +
    control.oauthRefreshTokens.length -
    controlExport.oauthRefreshTokens.length;
  if (dropped > 0) {
    console.log(
      `  ${dropped} credential rows skipped (user not migrated${onlyUsers ? " or not selected" : ""})`,
    );
  }
  if (summary.length > 0) console.table(summary);
  if (skippedTenants.length > 0) {
    console.log(`\nSkipped tenants (${skippedTenants.length}):`);
    console.table(skippedTenants);
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} user exports FAILED:`);
    console.table(failures);
    process.exitCode = 1;
  }
}

await main();
