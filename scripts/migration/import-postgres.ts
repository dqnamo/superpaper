#!/usr/bin/env node
/**
 * Loads a Superlayer export (scripts/migration/export-superlayer.ts) into the
 * Postgres schema from db/migrations.
 *
 *   DATABASE_URL=postgres://… node scripts/migration/import-postgres.ts \
 *     --in ./superlayer-export [--user <userId> ...] [--verify-only]
 *
 * Environment:
 *   DATABASE_URL_DIRECT or DATABASE_URL  target database, already migrated
 *                                        with `node scripts/migrate.mjs`
 *
 * - Idempotent: every insert is `on conflict do nothing`, so re-running only
 *   fills in what is missing. It never overwrites a row that already exists;
 *   to redo a user, delete their `users` row (everything cascades) and re-run.
 * - One transaction per user (account, schema, records, links, views), then
 *   one for OAuth clients, API keys and OAuth grants/tokens.
 * - Record data is checked against the user's schema: unknown fields are
 *   dropped, dates become ISO-8601 strings, and type mismatches are reported
 *   and kept as they are.
 * - Ends with a verification pass that checks every importable row from the
 *   export is in the database. `--verify-only` runs just that pass.
 *
 * Exits non-zero if a user failed to import or verification found a gap.
 *
 * Plain Node runs this file (type stripping), so it only uses erasable
 * TypeScript and copies the little app logic it needs instead of importing it.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import postgres from "postgres";

// ---------------------------------------------------------------------------
// Export format (kept in sync with export-superlayer.ts by hand)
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

type Row = Record<string, unknown>;

type ControlExport = {
  users: { id: string; email: string; tenantStatus?: string }[];
  apiKeys?: Row[];
  oauthClients?: Row[];
  oauthGrants?: Row[];
  oauthAccessTokens?: Row[];
  oauthRefreshTokens?: Row[];
  skippedTenants?: unknown[];
};
type UserExport = {
  userId: string;
  email: string;
  appId?: string;
  schema: SchemaSpec;
  records: {
    id: string;
    entity: string;
    data: Row;
    createdAt?: string;
    updatedAt?: string;
  }[];
  links: { link: string; sourceId: string; targetId: string }[];
  views: Row[];
};

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const { values: args } = parseArgs({
  options: {
    in: { type: "string", default: "./superlayer-export" },
    user: { type: "string", multiple: true },
    "verify-only": { type: "boolean", default: false },
  },
});

const databaseUrl = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Set DATABASE_URL (or DATABASE_URL_DIRECT).");
  process.exit(1);
}
const inDir = path.resolve(String(args.in));
const onlyUsers = args.user ? new Set(args.user) : undefined;
const verifyOnly = args["verify-only"] === true;
const importedAt = new Date().toISOString();
const CHUNK = 1000;

const sql = postgres(databaseUrl, {
  max: 1,
  onnotice: () => {},
  prepare: false,
});
type Db = postgres.Sql | postgres.TransactionSql;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function isPlainObject(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** ISO-8601 for a Superlayer date (epoch ms, numeric string, or date string). */
function isoDate(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return;
  if (typeof value === "boolean" || typeof value === "object") return;
  const date =
    typeof value === "number"
      ? new Date(value)
      : /^-?\d+$/.test(String(value))
        ? new Date(Number(value))
        : new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Copied from lib/data/ids.ts. */
function linkRowId(link: string, sourceId: string, targetId: string): string {
  return `${sourceId}:${link}:${targetId}`;
}

/** Collects repeated warnings as counts so large imports stay readable. */
class Warnings {
  counts = new Map<string, number>();
  add(message: string) {
    this.counts.set(message, (this.counts.get(message) ?? 0) + 1);
  }
  print(prefix: string) {
    for (const [message, count] of this.counts) {
      console.warn(
        `${prefix}warning: ${message}${count > 1 ? ` (×${count})` : ""}`,
      );
    }
  }
}

/**
 * Inserts rows through one jsonb parameter per chunk, so values are typed by
 * the column list rather than inferred by the driver. Returns rows inserted.
 */
async function insertRows(
  db: Db,
  table: string,
  columns: Record<string, string>,
  rows: Row[],
): Promise<number> {
  const names = Object.keys(columns);
  const definition = names.map((name) => `${name} ${columns[name]}`).join(", ");
  let inserted = 0;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    const result = await db.unsafe(
      `insert into ${table} (${names.join(", ")})
       select ${names.join(", ")} from jsonb_to_recordset($1::text::jsonb) as r(${definition})
       on conflict do nothing`,
      [JSON.stringify(chunk)],
    );
    inserted += result.count;
  }
  return inserted;
}

/** How many of `ids` exist in `table` (optionally for one user). */
async function countPresent(
  db: Db,
  table: string,
  ids: string[],
  userId?: string,
): Promise<number> {
  if (ids.length === 0) return 0;
  const idType = table === "record_links" ? "text" : "uuid";
  const [row] = await db.unsafe(
    `select count(*)::int as count from ${table}
     where id in (select jsonb_array_elements_text($1::text::jsonb)::${idType})
     ${userId ? "and user_id = $2::uuid" : ""}`,
    userId ? [JSON.stringify(ids), userId] : [JSON.stringify(ids)],
  );
  return Number(row?.count ?? 0);
}

// ---------------------------------------------------------------------------
// Schema (copied from lib/schema/spec.ts and lib/schema/fingerprint.ts)
// ---------------------------------------------------------------------------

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

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function schemaFingerprint(schema: SchemaSpec): string {
  return createHash("sha256")
    .update(stableStringify(normalizeSchemaSpec(schema)))
    .digest("hex");
}

function canonicalSide(side: LinkSideSpec): LinkSideSpec {
  const result: LinkSideSpec = {
    entity: side.entity,
    label: side.label,
    has: side.has === "one" ? "one" : "many",
  };
  if (side.required !== undefined) result.required = side.required;
  if (side.onDelete !== undefined) result.onDelete = side.onDelete;
  return result;
}

/**
 * The export's schema with every key in the order `parseSchemaSpec` (zod)
 * produces, so the fingerprint matches what the app computes for the same
 * schema regardless of how the JSON file happened to be ordered.
 */
function canonicalSchema(input: unknown): SchemaSpec {
  if (
    !isPlainObject(input) ||
    !Array.isArray(input.entities) ||
    !Array.isArray(input.links)
  ) {
    throw new Error("schema is missing or malformed");
  }
  const entities = (input.entities as EntitySpec[]).map((entity) => {
    if (typeof entity?.name !== "string" || !Array.isArray(entity.fields)) {
      throw new Error("schema has a malformed entity");
    }
    return {
      name: entity.name,
      fields: entity.fields.map((field) => ({
        name: String(field.name),
        type: field.type,
        optional: field.optional === true,
        indexed: field.indexed === true,
        unique: field.unique === true,
      })),
    };
  });
  const links = (input.links as LinkSpec[]).map((link) => {
    if (typeof link?.name !== "string" || !link.forward || !link.reverse) {
      throw new Error("schema has a malformed link");
    }
    return {
      name: link.name,
      forward: canonicalSide(link.forward),
      reverse: canonicalSide(link.reverse),
    };
  });
  return normalizeSchemaSpec({ entities, links });
}

// ---------------------------------------------------------------------------
// Views (copied from lib/views/spec.ts and lib/schema/filters.ts)
// ---------------------------------------------------------------------------

const VIEW_LIMIT_MAX = 100;
const FILTER_OPERATORS = ["eq", "not", "like", "gt", "gte", "lt", "lte", "in"];

type FilterSpec = { field: string; operator: string; value: unknown };

function parseFilters(value: unknown): FilterSpec[] {
  if (!Array.isArray(value)) return [];
  const valid = value.every(
    (item) =>
      isPlainObject(item) &&
      typeof item.field === "string" &&
      FILTER_OPERATORS.includes(item.operator as string),
  );
  return valid ? (value as FilterSpec[]) : [];
}

function parseSort(
  value: unknown,
): { field: string; direction: string } | undefined {
  if (
    isPlainObject(value) &&
    typeof value.field === "string" &&
    (value.direction === "asc" || value.direction === "desc")
  ) {
    return { field: value.field, direction: value.direction };
  }
}

function combineClauses(clauses: Row[]): Row | undefined {
  if (clauses.length === 0) return;
  return clauses.length === 1 ? clauses[0] : { and: clauses };
}

function legacyViewQuery(stored: Row): Row {
  const entity = typeof stored.entity === "string" ? stored.entity : "";
  const clauses = parseFilters(stored.filters ?? []).map((filter) =>
    filter.operator === "eq"
      ? { [filter.field]: filter.value }
      : { [filter.field]: { [`$${filter.operator}`]: filter.value } },
  );
  const sort = parseSort(stored.sort);
  const options: Row = {
    limit:
      typeof stored.limit === "number" && Number.isFinite(stored.limit)
        ? Math.max(1, Math.min(stored.limit, VIEW_LIMIT_MAX))
        : 50,
  };
  const where = combineClauses(clauses);
  if (where) options.where = where;
  const columns = Array.isArray(stored.columns)
    ? stored.columns.filter(
        (column): column is string => typeof column === "string",
      )
    : [];
  if (columns.length > 0) options.fields = ["id", ...new Set(columns)];
  options.order = sort
    ? { [sort.field]: sort.direction }
    : { serverCreatedAt: "desc" };
  return entity ? { [entity]: { $: options } } : {};
}

// ---------------------------------------------------------------------------
// Per-user transformation
// ---------------------------------------------------------------------------

function matchesType(type: FieldType, value: unknown): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    default:
      return true;
  }
}

type PreparedUser = {
  schema: SchemaSpec;
  records: Row[];
  links: Row[];
  views: Row[];
};

function prepareUser(exported: UserExport, warnings: Warnings): PreparedUser {
  const userId = exported.userId;
  const schema = canonicalSchema(exported.schema);
  const entities = new Map(
    schema.entities.map((entity) => [entity.name, entity]),
  );

  const records: Row[] = [];
  const entityOf = new Map<string, string>();
  for (const record of exported.records ?? []) {
    if (!isUuid(record.id)) {
      warnings.add(`record id is not a UUID, skipped: ${String(record.id)}`);
      continue;
    }
    if (entityOf.has(record.id)) {
      warnings.add("duplicate record id in export, kept the first");
      continue;
    }
    const entity = entities.get(record.entity);
    if (!entity) {
      warnings.add(`record of unknown entity "${record.entity}" skipped`);
      continue;
    }
    const raw = isPlainObject(record.data) ? record.data : {};
    const known = new Set(entity.fields.map((field) => field.name));
    for (const key of Object.keys(raw)) {
      if (!known.has(key) && raw[key] !== null && raw[key] !== undefined) {
        warnings.add(`dropped unknown field ${entity.name}.${key}`);
      }
    }
    const data: Row = {};
    for (const field of entity.fields) {
      const value = raw[field.name];
      if (value === null || value === undefined) {
        if (!field.optional) {
          warnings.add(`required field ${entity.name}.${field.name} is empty`);
        }
        continue;
      }
      if (field.type === "date") {
        const iso = isoDate(value);
        if (iso) {
          data[field.name] = iso;
        } else {
          warnings.add(
            `${entity.name}.${field.name} is not a valid date, kept as is`,
          );
          data[field.name] = value;
        }
        continue;
      }
      if (!matchesType(field.type, value)) {
        warnings.add(
          `${entity.name}.${field.name} expected ${field.type}, got ${typeof value}; kept as is`,
        );
      }
      data[field.name] = value;
    }
    const createdAt =
      isoDate(record.createdAt) ?? isoDate(raw.createdAt) ?? importedAt;
    const updatedAt =
      isoDate(record.updatedAt) ?? isoDate(raw.updatedAt) ?? createdAt;
    entityOf.set(record.id, entity.name);
    records.push({
      id: record.id,
      user_id: userId,
      entity: entity.name,
      data,
      created_at: createdAt,
      updated_at: updatedAt,
    });
  }

  const linkSpecs = new Map(schema.links.map((link) => [link.name, link]));
  const links: Row[] = [];
  const linkIds = new Set<string>();
  const forwardCounts = new Map<string, number>();
  const reverseCounts = new Map<string, number>();
  for (const link of exported.links ?? []) {
    const spec = linkSpecs.get(link.link);
    if (!spec) {
      warnings.add(`link of unknown relation "${link.link}" skipped`);
      continue;
    }
    if (
      entityOf.get(link.sourceId) !== spec.forward.entity ||
      entityOf.get(link.targetId) !== spec.reverse.entity
    ) {
      warnings.add(`link ${link.link} to a missing record skipped`);
      continue;
    }
    const id = linkRowId(spec.name, link.sourceId, link.targetId);
    if (linkIds.has(id)) continue;
    linkIds.add(id);
    const forwardKey = `${spec.name}:${link.sourceId}`;
    const reverseKey = `${spec.name}:${link.targetId}`;
    forwardCounts.set(forwardKey, (forwardCounts.get(forwardKey) ?? 0) + 1);
    reverseCounts.set(reverseKey, (reverseCounts.get(reverseKey) ?? 0) + 1);
    if (spec.forward.has === "one" && forwardCounts.get(forwardKey) === 2) {
      warnings.add(
        `${spec.name}: a ${spec.forward.entity} links to more than one ${spec.reverse.entity}`,
      );
    }
    if (spec.reverse.has === "one" && reverseCounts.get(reverseKey) === 2) {
      warnings.add(
        `${spec.name}: a ${spec.reverse.entity} is linked from more than one ${spec.forward.entity}`,
      );
    }
    links.push({
      id,
      user_id: userId,
      link: spec.name,
      source_id: link.sourceId,
      target_id: link.targetId,
    });
  }

  const views: Row[] = [];
  const slugs = new Set<string>();
  const viewIds = new Set<string>();
  for (const stored of exported.views ?? []) {
    if (!isUuid(stored.id) || viewIds.has(stored.id)) {
      warnings.add("view with a missing, invalid or duplicate id skipped");
      continue;
    }
    viewIds.add(stored.id);
    let query: Row;
    if (isPlainObject(stored.query)) {
      query = stored.query;
    } else {
      query = legacyViewQuery(stored);
      warnings.add("converted a legacy view to a query");
      if (Object.keys(query).length === 0) {
        warnings.add(
          "legacy view without an entity imported with an empty query",
        );
      }
    }
    const baseSlug =
      typeof stored.slug === "string" && stored.slug ? stored.slug : stored.id;
    let slug = baseSlug;
    for (let suffix = 2; slugs.has(slug); suffix += 1) {
      slug = `${baseSlug}-${suffix}`;
    }
    if (slug !== baseSlug)
      warnings.add(`duplicate view slug renamed to ${slug}`);
    slugs.add(slug);
    const createdAt = isoDate(stored.createdAt) ?? importedAt;
    views.push({
      id: stored.id,
      user_id: userId,
      slug,
      name: typeof stored.name === "string" ? stored.name : "Untitled view",
      description:
        typeof stored.description === "string" ? stored.description : null,
      query,
      parameters: isPlainObject(stored.parameters) ? stored.parameters : null,
      created_at: createdAt,
      updated_at: isoDate(stored.updatedAt) ?? createdAt,
    });
  }

  return { schema, records, links, views };
}

// ---------------------------------------------------------------------------
// Control rows
// ---------------------------------------------------------------------------

type ColumnKind = "uuid" | "text" | "jsonb" | "timestamptz";
type ColumnMap = [
  column: string,
  source: string,
  kind: ColumnKind,
  required: boolean,
][];

const CONTROL_TABLES: {
  key: keyof ControlExport;
  table: string;
  columns: ColumnMap;
}[] = [
  {
    key: "oauthClients",
    table: "oauth_clients",
    columns: [
      ["id", "id", "uuid", true],
      ["client_id", "clientId", "text", true],
      ["client_name", "clientName", "text", false],
      ["redirect_uris", "redirectUris", "jsonb", true],
      ["created_at", "createdAt", "timestamptz", false],
    ],
  },
  {
    key: "apiKeys",
    table: "api_keys",
    columns: [
      ["id", "id", "uuid", true],
      ["user_id", "userId", "uuid", true],
      ["name", "name", "text", true],
      ["key_hash", "keyHash", "text", true],
      ["hint", "hint", "text", true],
      ["created_at", "createdAt", "timestamptz", false],
      ["revoked_at", "revokedAt", "timestamptz", false],
    ],
  },
  {
    key: "oauthGrants",
    table: "oauth_grants",
    columns: [
      ["id", "id", "uuid", true],
      ["user_id", "userId", "uuid", true],
      ["client_id", "clientId", "text", true],
      ["scopes", "scopes", "jsonb", true],
      ["resource", "resource", "text", true],
      ["created_at", "createdAt", "timestamptz", false],
      ["revoked_at", "revokedAt", "timestamptz", false],
    ],
  },
  {
    key: "oauthAccessTokens",
    table: "oauth_access_tokens",
    columns: [
      ["id", "id", "uuid", true],
      ["token_hash", "tokenHash", "text", true],
      ["user_id", "userId", "uuid", true],
      ["client_id", "clientId", "text", true],
      ["scopes", "scopes", "jsonb", true],
      ["resource", "resource", "text", true],
      ["expires_at", "expiresAt", "timestamptz", true],
      ["revoked_at", "revokedAt", "timestamptz", false],
      ["created_at", "createdAt", "timestamptz", false],
    ],
  },
  {
    key: "oauthRefreshTokens",
    table: "oauth_refresh_tokens",
    columns: [
      ["id", "id", "uuid", true],
      ["token_hash", "tokenHash", "text", true],
      ["family_id", "familyId", "text", true],
      ["user_id", "userId", "uuid", true],
      ["client_id", "clientId", "text", true],
      ["scopes", "scopes", "jsonb", true],
      ["resource", "resource", "text", true],
      ["expires_at", "expiresAt", "timestamptz", true],
      ["rotated_at", "rotatedAt", "timestamptz", false],
      ["revoked_at", "revokedAt", "timestamptz", false],
      ["created_at", "createdAt", "timestamptz", false],
    ],
  },
];

/** Maps a Superlayer control row to table columns, or explains why not. */
function mapControlRow(row: Row, columns: ColumnMap): Row | string {
  const result: Row = {};
  for (const [column, source, kind, required] of columns) {
    const value = row[source];
    let mapped: unknown = null;
    if (value !== null && value !== undefined) {
      if (kind === "uuid") mapped = isUuid(value) ? value : undefined;
      else if (kind === "text")
        mapped = typeof value === "string" ? value : undefined;
      else if (kind === "timestamptz") mapped = isoDate(value);
      else mapped = value;
      if (mapped === undefined) return `invalid ${source}`;
    }
    if (mapped === null && required) return `missing ${source}`;
    // created_at is not null with a default; fill it rather than dropping it.
    if (mapped === null && column === "created_at") mapped = importedAt;
    result[column] = mapped;
  }
  return result;
}

function columnTypes(columns: ColumnMap): Record<string, string> {
  return Object.fromEntries(columns.map(([column, , kind]) => [column, kind]));
}

// ---------------------------------------------------------------------------
// Import and verification
// ---------------------------------------------------------------------------

const RECORD_COLUMNS = {
  id: "uuid",
  user_id: "uuid",
  entity: "text",
  data: "jsonb",
  created_at: "timestamptz",
  updated_at: "timestamptz",
};
const LINK_COLUMNS = {
  id: "text",
  user_id: "uuid",
  link: "text",
  source_id: "uuid",
  target_id: "uuid",
};
const VIEW_COLUMNS = {
  id: "uuid",
  user_id: "uuid",
  slug: "text",
  name: "text",
  description: "text",
  query: "jsonb",
  parameters: "jsonb",
  created_at: "timestamptz",
  updated_at: "timestamptz",
};

async function importUser(
  user: { id: string; email: string },
  prepared: PreparedUser | undefined,
) {
  return sql.begin(async (tx) => {
    await tx`insert into users (id, email) values (${user.id}, ${user.email})
             on conflict do nothing`;
    const [existing] =
      await tx`select id from users where email = ${user.email}`;
    if (existing?.id !== user.id) {
      throw new Error(
        `email ${user.email} already belongs to user ${String(existing?.id)}`,
      );
    }
    if (!prepared) return { records: 0, links: 0, views: 0 };
    await tx`insert into user_schemas (user_id, spec, fingerprint)
             values (${user.id}, ${JSON.stringify(prepared.schema)}::text::jsonb,
                     ${schemaFingerprint(prepared.schema)})
             on conflict do nothing`;
    return {
      records: await insertRows(
        tx,
        "records",
        RECORD_COLUMNS,
        prepared.records,
      ),
      links: await insertRows(tx, "record_links", LINK_COLUMNS, prepared.links),
      views: await insertRows(tx, "views", VIEW_COLUMNS, prepared.views),
    };
  });
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

async function main() {
  const control = await readJson<ControlExport>(
    path.join(inDir, "control.json"),
  );
  const userDir = path.join(inDir, "users");
  const userFiles = new Set(
    (await readdir(userDir).catch(() => [] as string[]))
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length)),
  );
  const users = control.users.filter(
    (user) => !onlyUsers || onlyUsers.has(user.id),
  );
  const listed = new Set(control.users.map((user) => user.id));
  for (const id of userFiles) {
    if (!listed.has(id)) {
      console.warn(
        `warning: users/${id}.json has no entry in control.json, skipped`,
      );
    }
  }

  let failed = false;
  const report: Row[] = [];
  const importedUserIds = new Set<string>();

  for (const user of users) {
    const warnings = new Warnings();
    let prepared: PreparedUser | undefined;
    const counts = {
      user: user.email,
      schema: "-",
      records: "-",
      links: "-",
      views: "-",
      status: "ok",
    };
    try {
      if (!isUuid(user.id)) throw new Error("user id is not a UUID");
      let exported: UserExport | undefined;
      if (userFiles.has(user.id)) {
        exported = await readJson<UserExport>(
          path.join(userDir, `${user.id}.json`),
        );
        if (exported.userId !== user.id) {
          throw new Error(
            `users/${user.id}.json belongs to ${exported.userId}`,
          );
        }
        prepared = prepareUser(exported, warnings);
      }
      if (!exported && user.tenantStatus === "ready") {
        // The export lists a ready workspace but has no file for it.
        throw new Error(`users/${user.id}.json is missing`);
      }
      if (!verifyOnly) await importUser(user, prepared);

      const [present] = await sql`select
          (select count(*)::int from users where id = ${user.id}) as user,
          (select count(*)::int from user_schemas where user_id = ${user.id}) as schema`;
      if (present?.user !== 1) throw new Error("user row is missing");
      importedUserIds.add(user.id);
      if (prepared && exported) {
        const pairs: [keyof typeof counts, string, Row[], number][] = [
          [
            "records",
            "records",
            prepared.records,
            exported.records?.length ?? 0,
          ],
          [
            "links",
            "record_links",
            prepared.links,
            exported.links?.length ?? 0,
          ],
          ["views", "views", prepared.views, exported.views?.length ?? 0],
        ];
        counts.schema = present.schema === 1 ? "ok" : "MISSING";
        if (present.schema !== 1) counts.status = "MISMATCH";
        for (const [key, table, rows, exportedCount] of pairs) {
          const inDb = await countPresent(
            sql,
            table,
            rows.map((row) => String(row.id)),
            user.id,
          );
          // exported → importable → present in the database
          (counts as Record<string, string>)[key] =
            `${exportedCount}→${rows.length}→${inDb}`;
          if (inDb !== rows.length) counts.status = "MISMATCH";
        }
      } else {
        counts.status = `ok (no workspace: ${user.tenantStatus ?? "none"})`;
      }
    } catch (error) {
      counts.status = `FAILED: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (counts.status.startsWith("FAILED") || counts.status === "MISMATCH") {
      failed = true;
    }
    warnings.print(`[${user.email}] `);
    report.push(counts);
  }

  // Control-plane rows: OAuth clients, then credentials of imported users.
  const controlReport: Row[] = [];
  const controlRows: {
    table: string;
    columns: ColumnMap;
    rows: Row[];
    exported: number;
  }[] = [];
  const controlWarnings = new Warnings();
  for (const { key, table, columns } of CONTROL_TABLES) {
    const source = (control[key] as Row[] | undefined) ?? [];
    const rows: Row[] = [];
    for (const row of source) {
      const mapped = mapControlRow(row, columns);
      if (typeof mapped === "string") {
        controlWarnings.add(`${table}: row skipped, ${mapped}`);
        continue;
      }
      if ("user_id" in mapped && !importedUserIds.has(String(mapped.user_id))) {
        if (!onlyUsers)
          controlWarnings.add(`${table}: row of a user not migrated skipped`);
        continue;
      }
      rows.push(mapped);
    }
    controlRows.push({ table, columns, rows, exported: source.length });
  }
  if (!verifyOnly) {
    try {
      await sql.begin(async (tx) => {
        for (const { table, columns, rows } of controlRows) {
          await insertRows(tx, table, columnTypes(columns), rows);
        }
      });
    } catch (error) {
      failed = true;
      console.error(
        `Control import FAILED: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  for (const { table, rows, exported } of controlRows) {
    const inDb = await countPresent(
      sql,
      table,
      rows.map((row) => String(row.id)),
    );
    const ok = inDb === rows.length;
    if (!ok) failed = true;
    controlReport.push({
      table,
      exported,
      importable: rows.length,
      inDatabase: inDb,
      status: !ok
        ? "MISMATCH"
        : rows.length < exported
          ? `ok (${exported - rows.length} skipped)`
          : "ok",
    });
  }
  controlWarnings.print("[control] ");

  console.log(
    `\n${verifyOnly ? "Verified" : "Imported"} ${inDir}` +
      "\nRecord, link and view columns read exported→importable→in database.",
  );
  console.table(report);
  console.table(controlReport);
  if ((control.skippedTenants?.length ?? 0) > 0) {
    console.log(
      `${control.skippedTenants?.length} tenants were skipped at export; see control.json.`,
    );
  }
  if (failed) {
    console.error("Import finished with failures or mismatches (see above).");
    process.exitCode = 1;
  } else {
    console.log("All importable rows are present in the database.");
  }
}

try {
  await main();
} finally {
  await sql.end({ timeout: 5 });
}
