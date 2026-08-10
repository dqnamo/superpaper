import "server-only";
import { type AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { requireScope } from "@/lib/oauth/token-state";
import { parseSchemaSpec, renameSpecSchema } from "@/lib/schema/spec";
import {
  viewCreateSchema,
  viewSlugSchema,
  viewUpdateSchema,
} from "@/lib/views/spec";
import {
  createRecord,
  deleteRecord,
  linkRecords,
  listRecords,
  updateRecord,
} from "./record-service";
import {
  applySchemaPlan,
  createSchemaPlan,
  getLiveSchema,
} from "./schema-service";
import {
  createView,
  deleteView,
  listViews,
  runView,
  updateView,
} from "./view-service";

function identity(auth: AuthInfo | undefined): string {
  const userId = auth?.extra?.userId;
  if (typeof userId !== "string")
    throw new Error("Authenticated Projectpaper user is missing.");
  return userId;
}

function scope(auth: AuthInfo | undefined, required: string) {
  requireScope(auth?.scopes ?? [], required);
}

function result(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

const filters = z
  .array(
    z.object({
      field: z.string(),
      operator: z.enum(["eq", "not", "like", "gt", "gte", "lt", "lte", "in"]),
      value: z.unknown(),
    }),
  )
  .optional();

const recordLinkInput = z.object({
  entity: z.string(),
  id: z.string().uuid(),
  label: z.string(),
  targetIds: z.union([
    z.string().uuid(),
    z.array(z.string().uuid()).min(1).max(100),
  ]),
});

export function createProjectpaperMcpServer(auth: AuthInfo | undefined) {
  const server = new McpServer(
    { name: "projectpaper", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "schema_get",
    {
      title: "Get schema",
      description:
        "Return the live Projectpaper schema for the authenticated user.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      scope(auth, "schema:read");
      return result({ schema: await getLiveSchema(identity(auth)) });
    },
  );

  server.registerTool(
    "schema_plan",
    {
      title: "Plan schema change",
      description:
        "Validate a proposed schema and create a ten-minute, fingerprint-bound migration plan.",
      inputSchema: z.object({
        schema: z.unknown(),
        renames: z.unknown().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ schema, renames }) => {
      scope(auth, "schema:write");
      return result({
        plan: await createSchemaPlan(
          identity(auth),
          parseSchemaSpec(schema),
          renameSpecSchema.parse(renames ?? []),
        ),
      });
    },
  );

  server.registerTool(
    "schema_apply",
    {
      title: "Apply schema plan",
      description:
        "Apply a previously returned schema plan if it is unexpired and the live fingerprint is unchanged.",
      inputSchema: z.object({ planId: z.string().uuid() }),
      annotations: { destructiveHint: true },
    },
    async ({ planId }) => {
      scope(auth, "schema:write");
      return result({ schema: await applySchemaPlan(identity(auth), planId) });
    },
  );

  server.registerTool(
    "records_list",
    {
      title: "List records",
      description:
        "List up to 100 records from an entity, with validated filters and indexed sorting.",
      inputSchema: z.object({
        entity: z.string(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
        sort: z
          .object({ field: z.string(), direction: z.enum(["asc", "desc"]) })
          .optional(),
        filters,
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ entity, limit, offset, sort, filters: where }) => {
      scope(auth, "data:read");
      return result(
        await listRecords(identity(auth), entity, {
          limit,
          offset,
          sort,
          filters: where,
        }),
      );
    },
  );

  server.registerTool(
    "records_create",
    {
      title: "Create record",
      description:
        "Create a record after validating all fields against the live schema.",
      inputSchema: z.object({
        entity: z.string(),
        data: z.record(z.string(), z.unknown()),
      }),
    },
    async ({ entity, data }) => {
      scope(auth, "data:write");
      return result(await createRecord(identity(auth), entity, data));
    },
  );

  server.registerTool(
    "records_update",
    {
      title: "Update record",
      description:
        "Update a record after validating the changed fields against the live schema.",
      inputSchema: z.object({
        entity: z.string(),
        id: z.string().uuid(),
        data: z.record(z.string(), z.unknown()),
      }),
    },
    async ({ entity, id, data }) => {
      scope(auth, "data:write");
      return result(await updateRecord(identity(auth), entity, id, data));
    },
  );

  server.registerTool(
    "records_delete",
    {
      title: "Delete record",
      description:
        "Delete a record. The caller must explicitly pass confirm: true.",
      inputSchema: z.object({
        entity: z.string(),
        id: z.string().uuid(),
        confirm: z.literal(true),
      }),
      annotations: { destructiveHint: true },
    },
    async ({ entity, id }) => {
      scope(auth, "data:write");
      return result(await deleteRecord(identity(auth), entity, id));
    },
  );

  server.registerTool(
    "records_link",
    {
      title: "Link records",
      description:
        "Link a record to one or more target records using a relationship label from the live schema.",
      inputSchema: recordLinkInput,
    },
    async ({ entity, id, label, targetIds }) => {
      scope(auth, "data:write");
      const userId = identity(auth);
      const schema = await getLiveSchema(userId);
      return result(
        await linkRecords(userId, schema, entity, id, label, targetIds),
      );
    },
  );

  server.registerTool(
    "views_list",
    {
      title: "List saved views",
      description:
        "List every saved view with its entity, filters, sort, and column selection.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      scope(auth, "data:read");
      return result({ views: await listViews(identity(auth)) });
    },
  );

  server.registerTool(
    "views_run",
    {
      title: "Run a saved view",
      description:
        "Run a saved view by slug and return its records. Filters and sort are re-validated against the live schema first.",
      inputSchema: z.object({
        slug: viewSlugSchema,
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug, limit, offset }) => {
      scope(auth, "data:read");
      return result(await runView(identity(auth), slug, { limit, offset }));
    },
  );

  server.registerTool(
    "views_create",
    {
      title: "Create a saved view",
      description:
        "Save a named query over one entity. The entity, filters, sort, and columns are validated against the live schema, and the slug is derived from the name when omitted.",
      inputSchema: viewCreateSchema,
    },
    async (input) => {
      scope(auth, "data:write");
      return result({ view: await createView(identity(auth), input) });
    },
  );

  server.registerTool(
    "views_update",
    {
      title: "Update a saved view",
      description:
        "Update a saved view by slug. Omitted fields are left unchanged; pass null to clear an optional field.",
      inputSchema: z.object({
        slug: viewSlugSchema,
        patch: viewUpdateSchema,
      }),
    },
    async ({ slug, patch }) => {
      scope(auth, "data:write");
      return result({ view: await updateView(identity(auth), slug, patch) });
    },
  );

  server.registerTool(
    "views_delete",
    {
      title: "Delete a saved view",
      description:
        "Delete a saved view. Records are never touched. The caller must explicitly pass confirm: true.",
      inputSchema: z.object({
        slug: viewSlugSchema,
        confirm: z.literal(true),
      }),
      annotations: { destructiveHint: true },
    },
    async ({ slug }) => {
      scope(auth, "data:write");
      return result(await deleteView(identity(auth), slug));
    },
  );

  server.registerTool(
    "records_unlink",
    {
      title: "Unlink records",
      description:
        "Remove a relationship between a record and one or more target records without deleting either record.",
      inputSchema: recordLinkInput,
    },
    async ({ entity, id, label, targetIds }) => {
      scope(auth, "data:write");
      const userId = identity(auth);
      const schema = await getLiveSchema(userId);
      return result(
        await linkRecords(userId, schema, entity, id, label, targetIds, true),
      );
    },
  );

  return server;
}
