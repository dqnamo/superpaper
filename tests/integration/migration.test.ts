/**
 * Runs scripts/migration/import-postgres.ts against a hand-written Superlayer
 * export in a fresh database. The exporter needs a live Superlayer app and is
 * not covered here.
 */
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { linkRowId } from "../../lib/data/ids";
import { schemaFingerprint } from "../../lib/schema/fingerprint";
import { parseSchemaSpec, type SchemaSpec } from "../../lib/schema/spec";
import { createTestDatabase, testDatabaseUrl } from "./database";

const ALICE = "0b6f8a8e-1c1d-4c55-9a51-7d0a3f9c1a01";
const BOB = "0b6f8a8e-1c1d-4c55-9a51-7d0a3f9c1a02"; // tenant never became ready
const CAROL = "0b6f8a8e-1c1d-4c55-9a51-7d0a3f9c1a03"; // not migrated

const NOTE_1 = "11111111-1111-4111-8111-111111111111";
const NOTE_2 = "11111111-1111-4111-8111-111111111112";
const TAG_1 = "22222222-2222-4222-8222-222222222221";
const TAG_2 = "22222222-2222-4222-8222-222222222222";
const TASK_1 = "33333333-3333-4333-8333-333333333331";
const STRAY = "44444444-4444-4444-8444-444444444441";
const VIEW_NEW = "55555555-5555-4555-8555-555555555551";
const VIEW_LEGACY = "55555555-5555-4555-8555-555555555552";

const schema: SchemaSpec = {
  entities: [
    {
      name: "tasks",
      fields: [
        {
          name: "title",
          type: "string",
          optional: false,
          indexed: false,
          unique: false,
        },
        {
          name: "status",
          type: "string",
          optional: false,
          indexed: true,
          unique: false,
        },
        {
          name: "dueAt",
          type: "date",
          optional: true,
          indexed: true,
          unique: false,
        },
      ],
    },
    {
      name: "notes",
      fields: [
        {
          name: "title",
          type: "string",
          optional: false,
          indexed: false,
          unique: false,
        },
        {
          name: "body",
          type: "string",
          optional: true,
          indexed: false,
          unique: false,
        },
        {
          name: "createdAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
      ],
    },
    {
      name: "tags",
      fields: [
        {
          name: "name",
          type: "string",
          optional: false,
          indexed: true,
          unique: true,
        },
      ],
    },
  ],
  links: [
    {
      name: "taskNote",
      forward: { entity: "tasks", label: "note", has: "one" },
      reverse: { entity: "notes", label: "tasks", has: "many" },
    },
    {
      name: "notesTags",
      forward: { entity: "notes", label: "tags", has: "many" },
      reverse: { entity: "tags", label: "notes", has: "many" },
    },
  ],
};

const legacyView = {
  id: VIEW_LEGACY,
  name: "Open tasks",
  slug: "open-tasks",
  entity: "tasks",
  filters: [
    { field: "status", operator: "eq", value: "open" },
    { field: "dueAt", operator: "lt", value: 1_800_000_000_000 },
  ],
  sort: { field: "dueAt", direction: "asc" },
  limit: 500,
  columns: ["title", "title", "status"],
  createdAt: 1_700_000_000_000,
  updatedAt: "2024-01-02T00:00:00.000Z",
};

const aliceExport = {
  formatVersion: 1,
  exportedAt: "2026-11-11T00:00:00.000Z",
  userId: ALICE,
  email: "alice@example.com",
  appId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  schema,
  records: [
    {
      id: NOTE_1,
      entity: "notes",
      // Epoch milliseconds, plus a field that is no longer in the schema.
      data: { title: "First", createdAt: 1_700_000_000_000, legacy: "drop me" },
      createdAt: "2023-11-14T22:13:20.000Z",
    },
    {
      id: NOTE_2,
      entity: "notes",
      data: { title: "Second", body: null, createdAt: "2024-03-01T10:00:00Z" },
    },
    { id: TAG_1, entity: "tags", data: { name: "work" } },
    { id: TAG_2, entity: "tags", data: { name: "home" } },
    {
      id: TASK_1,
      entity: "tasks",
      // `title` has the wrong type: kept, with a warning.
      data: { title: 42, status: "open", dueAt: "2026-01-02T03:04:05+01:00" },
    },
    { id: STRAY, entity: "gone", data: { title: "entity was deleted" } },
  ],
  links: [
    { link: "notesTags", sourceId: NOTE_1, targetId: TAG_1 },
    { link: "notesTags", sourceId: NOTE_1, targetId: TAG_2 },
    { link: "notesTags", sourceId: NOTE_2, targetId: TAG_1 },
    { link: "taskNote", sourceId: TASK_1, targetId: NOTE_1 },
    { link: "notesTags", sourceId: NOTE_2, targetId: STRAY },
  ],
  views: [
    {
      id: VIEW_NEW,
      name: "Recent notes",
      slug: "recent-notes",
      description: "Newest first",
      query: { notes: { $: { order: { createdAt: "desc" }, limit: 10 } } },
      parameters: { input: { tag: "work" } },
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-02T00:00:00.000Z",
    },
    legacyView,
  ],
};

const controlExport = {
  formatVersion: 1,
  exportedAt: "2026-11-11T00:00:00.000Z",
  controlAppId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  users: [
    { id: ALICE, email: "alice@example.com", tenantStatus: "ready" },
    { id: BOB, email: "bob@example.com", tenantStatus: "error" },
  ],
  apiKeys: [
    {
      id: "66666666-6666-4666-8666-666666666661",
      userId: ALICE,
      name: "CLI",
      keyHash: "hash-alice-key",
      hint: "pp_…abcd",
      createdAt: 1_700_000_000_000,
    },
    {
      id: "66666666-6666-4666-8666-666666666662",
      userId: CAROL,
      name: "Orphan",
      keyHash: "hash-carol-key",
      hint: "pp_…wxyz",
      createdAt: 1_700_000_000_000,
    },
  ],
  oauthClients: [
    {
      id: "77777777-7777-4777-8777-777777777771",
      clientId: "client-abc",
      clientName: "Claude",
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
      createdAt: "2025-05-01T00:00:00.000Z",
    },
  ],
  oauthGrants: [
    {
      id: "88888888-8888-4888-8888-888888888881",
      userId: ALICE,
      clientId: "client-abc",
      scopes: ["data:read", "data:write"],
      resource: "http://localhost:3000/mcp",
      createdAt: "2025-05-01T00:00:00.000Z",
    },
  ],
  oauthAccessTokens: [
    {
      id: "99999999-9999-4999-8999-999999999991",
      tokenHash: "hash-access",
      userId: ALICE,
      clientId: "client-abc",
      scopes: ["data:read"],
      resource: "http://localhost:3000/mcp",
      expiresAt: 1_900_000_000_000,
      createdAt: "2025-05-01T00:00:00.000Z",
    },
  ],
  oauthRefreshTokens: [
    {
      id: "aaaaaaaa-9999-4999-8999-999999999991",
      tokenHash: "hash-refresh",
      familyId: "family-1",
      userId: ALICE,
      clientId: "client-abc",
      scopes: ["data:read", "data:write"],
      resource: "http://localhost:3000/mcp",
      expiresAt: "2030-01-01T00:00:00.000Z",
      createdAt: "2025-05-01T00:00:00.000Z",
    },
  ],
  skippedTenants: [
    {
      userId: BOB,
      email: "bob@example.com",
      status: "error",
      reason: "data app not ready",
    },
  ],
};

describe.skipIf(!testDatabaseUrl)("Superlayer → Postgres import", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let sql: postgres.Sql;
  let exportDir: string;

  function runImporter(...extra: string[]) {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      DATABASE_URL: database.url,
    };
    delete env.DATABASE_URL_DIRECT;
    return spawnSync(
      "node",
      ["scripts/migration/import-postgres.ts", "--in", exportDir, ...extra],
      { env, encoding: "utf8" },
    );
  }

  beforeAll(async () => {
    database = await createTestDatabase();
    sql = postgres(database.url, { max: 1, onnotice: () => {} });
    exportDir = await mkdtemp(path.join(os.tmpdir(), "superpaper-export-"));
    await mkdir(path.join(exportDir, "users"));
    await writeFile(
      path.join(exportDir, "control.json"),
      JSON.stringify(controlExport),
    );
    await writeFile(
      path.join(exportDir, "users", `${ALICE}.json`),
      JSON.stringify(aliceExport),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.drop();
    if (exportDir) await rm(exportDir, { recursive: true, force: true });
  });

  it("imports the export and verifies it", () => {
    const result = runImporter();
    expect(result.stderr).toContain("dropped unknown field notes.legacy");
    expect(result.stderr).toContain("tasks.title expected string");
    expect(result.stdout).toContain("All importable rows are present");
    expect(result.status).toBe(0);
  });

  it("migrates accounts, but only those in the export", async () => {
    const users = await sql`select id, email from users order by email`;
    expect(users.map((user) => user.email)).toEqual([
      "alice@example.com",
      "bob@example.com",
    ]);
    const [bobSchema] =
      await sql`select count(*)::int as count from user_schemas where user_id = ${BOB}`;
    expect(bobSchema.count).toBe(0);
  });

  it("stores the schema with the app's fingerprint", async () => {
    const [row] =
      await sql`select spec, fingerprint from user_schemas where user_id = ${ALICE}`;
    expect(row.fingerprint).toBe(schemaFingerprint(parseSchemaSpec(schema)));
    expect(schemaFingerprint(parseSchemaSpec(row.spec))).toBe(row.fingerprint);
  });

  it("keeps record ids, schema fields only, and ISO dates", async () => {
    const records = await sql`
      select id, entity, data, created_at, updated_at from records
      where user_id = ${ALICE} order by id`;
    expect(records.map((record) => record.id)).toEqual([
      NOTE_1,
      NOTE_2,
      TAG_1,
      TAG_2,
      TASK_1,
    ]);
    const byId = new Map(records.map((record) => [record.id, record]));
    expect(byId.get(NOTE_1)?.data).toEqual({
      title: "First",
      createdAt: "2023-11-14T22:13:20.000Z",
    });
    expect(byId.get(NOTE_1)?.created_at.toISOString()).toBe(
      "2023-11-14T22:13:20.000Z",
    );
    expect(byId.get(NOTE_2)?.data).toEqual({
      title: "Second",
      createdAt: "2024-03-01T10:00:00.000Z",
    });
    expect(byId.get(NOTE_2)?.created_at.toISOString()).toBe(
      "2024-03-01T10:00:00.000Z",
    );
    expect(byId.get(TASK_1)?.data).toEqual({
      title: 42,
      status: "open",
      dueAt: "2026-01-02T02:04:05.000Z",
    });
  });

  it("imports has-one and many-to-many links with derived ids", async () => {
    const links = await sql`
      select id, link, source_id, target_id from record_links
      where user_id = ${ALICE} order by id`;
    expect(links.map((link) => link.id).sort()).toEqual(
      [
        linkRowId("notesTags", NOTE_1, TAG_1),
        linkRowId("notesTags", NOTE_1, TAG_2),
        linkRowId("notesTags", NOTE_2, TAG_1),
        linkRowId("taskNote", TASK_1, NOTE_1),
      ].sort(),
    );
    const taskNote = links.find((link) => link.link === "taskNote");
    expect(taskNote?.source_id).toBe(TASK_1);
    expect(taskNote?.target_id).toBe(NOTE_1);
  });

  it("imports views and converts legacy views to queries", async () => {
    const views = await sql`
      select id, slug, name, description, query, parameters, created_at
      from views where user_id = ${ALICE} order by slug`;
    expect(views.map((view) => view.slug)).toEqual([
      "open-tasks",
      "recent-notes",
    ]);
    const [legacy, recent] = views;
    // Same result as legacyViewQuery in lib/views/spec.ts at the cut-over.
    expect(legacy.query).toEqual({
      tasks: {
        $: {
          limit: 100,
          where: {
            and: [{ status: "open" }, { dueAt: { $lt: 1_800_000_000_000 } }],
          },
          fields: ["id", "title", "status"],
          order: { dueAt: "asc" },
        },
      },
    });
    expect(legacy.parameters).toBeNull();
    expect(legacy.created_at.toISOString()).toBe("2023-11-14T22:13:20.000Z");
    expect(recent.description).toBe("Newest first");
    expect(recent.parameters).toEqual({ input: { tag: "work" } });
  });

  it("carries over API keys and OAuth state of migrated users only", async () => {
    const keys = await sql`select user_id, key_hash from api_keys`;
    expect(keys).toEqual([{ user_id: ALICE, key_hash: "hash-alice-key" }]);
    const [client] =
      await sql`select client_id, redirect_uris from oauth_clients`;
    expect(client.redirect_uris).toEqual([
      "https://claude.ai/api/mcp/auth_callback",
    ]);
    const [grant] = await sql`select scopes from oauth_grants`;
    expect(grant.scopes).toEqual(["data:read", "data:write"]);
    const [access] = await sql`select expires_at from oauth_access_tokens`;
    expect(access.expires_at.getTime()).toBe(1_900_000_000_000);
    const [refresh] = await sql`
      select token_hash, family_id, user_id, expires_at, rotated_at
      from oauth_refresh_tokens`;
    expect(refresh).toMatchObject({
      token_hash: "hash-refresh",
      family_id: "family-1",
      user_id: ALICE,
      rotated_at: null,
    });
    expect(refresh.expires_at.toISOString()).toBe("2030-01-01T00:00:00.000Z");
  });

  it("is idempotent and can verify on its own", async () => {
    const countAll = () => sql`
      select
        (select count(*)::int from users) as users,
        (select count(*)::int from records) as records,
        (select count(*)::int from record_links) as links,
        (select count(*)::int from views) as views,
        (select count(*)::int from api_keys) as keys,
        (select count(*)::int from oauth_refresh_tokens) as refresh`;
    const [before] = await countAll();
    const again = runImporter();
    expect(again.status).toBe(0);
    const verify = runImporter("--verify-only");
    expect(verify.status).toBe(0);
    expect(verify.stdout).toContain("Verified");
    const [after] = await countAll();
    expect(after).toEqual(before);
    expect(before).toEqual({
      users: 2,
      records: 5,
      links: 4,
      views: 2,
      keys: 1,
      refresh: 1,
    });
  });

  it("reports a gap when verification finds missing rows", async () => {
    await sql`delete from records where id = ${TAG_2}`;
    const verify = runImporter("--verify-only");
    expect(verify.status).toBe(1);
    expect(verify.stdout).toContain("MISMATCH");
  });
});
