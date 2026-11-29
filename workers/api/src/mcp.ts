import { type AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dataQueryInputSchema, dataTransactInputSchema } from "@/lib/data/spec";
import { HttpError } from "@/lib/errors";
import { requireScope } from "@/lib/oauth/token-state";
import { renameSpecSchema } from "@/lib/schema/spec";
import {
  viewCreateSchema,
  viewSlugSchema,
  viewUpdateSchema,
} from "@/lib/views/spec";
import type { Outcome } from "./workspace/workspace";

function identity(auth: AuthInfo | undefined): string {
  const userId = auth?.extra?.userId;
  if (typeof userId !== "string")
    throw new Error("Authenticated Superpaper user is missing.");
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

/** Turns a Workspace outcome back into a value or an HttpError. */
export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) {
    throw new HttpError(outcome.status, outcome.message, outcome.details);
  }
  return outcome.value;
}

/**
 * The Superpaper MCP server: the same tools, names, descriptions and input
 * schemas as before, answered by the caller's Workspace object.
 */
export function createSuperpaperMcpServer(
  env: Env,
  auth: AuthInfo | undefined,
) {
  const workspace = () => env.WORKSPACE.getByName(identity(auth));
  const server = new McpServer(
    { name: "superpaper", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "schema_get",
    {
      title: "Get schema",
      description:
        "Return the live Superpaper schema for the authenticated user.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      scope(auth, "schema:read");
      return result({ schema: unwrap(await workspace().getSchema()) });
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
        plan: unwrap(
          await workspace().planSchema(
            schema,
            renameSpecSchema.parse(renames ?? []),
          ),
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
      return result({ schema: unwrap(await workspace().applySchema(planId)) });
    },
  );

  server.registerTool(
    "query",
    {
      title: "Query data",
      description:
        "Run a validated SuperQL query over up to five entities. Call schema_get first when you do not know the entity fields or relationship labels. Supports nested relationships, field selection, filters, indexed sorting, and top-level pagination; returns results under data.",
      inputSchema: dataQueryInputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => {
      scope(auth, "data:read");
      return result(unwrap(await workspace().query(query)));
    },
  );

  server.registerTool(
    "transact",
    {
      title: "Transact data",
      description:
        "Atomically create, update, merge JSON fields, link, unlink, or delete records using operations validated against the live schema. A create may declare ref: 'name'; any later id or targetIds can use '@name'. Deletes require confirm: true unless dryRun is true.",
      inputSchema: dataTransactInputSchema,
      annotations: { destructiveHint: true },
    },
    async (input) => {
      scope(auth, "data:write");
      return result(unwrap(await workspace().transact(input)));
    },
  );

  server.registerTool(
    "views_list",
    {
      title: "List saved views",
      description:
        "List every saved view with its parameterized SuperQL query.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      scope(auth, "data:read");
      return result({ views: unwrap(await workspace().listViews()) });
    },
  );

  server.registerTool(
    "views_run",
    {
      title: "Run a saved view",
      description:
        "Resolve and run a saved view by slug. Input parameters override the defaults stored on the view.",
      inputSchema: z.object({
        slug: viewSlugSchema,
        params: z.record(z.string(), z.unknown()).optional(),
        timezone: z
          .string()
          .optional()
          .describe("IANA timezone used for system.today parameters."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug, params, timezone }) => {
      scope(auth, "data:read");
      return result(
        unwrap(await workspace().runView(slug, { params, timezone })),
      );
    },
  );

  server.registerTool(
    "views_create",
    {
      title: "Create a saved view",
      description:
        "Save a parameterized SuperQL query over one entity. Use {$param: 'system.today.start'} or {$param: 'input.name'} as complete JSON values. Input defaults belong in parameters.",
      inputSchema: viewCreateSchema,
    },
    async (input) => {
      scope(auth, "data:write");
      return result({ view: unwrap(await workspace().createView(input)) });
    },
  );

  server.registerTool(
    "views_update",
    {
      title: "Update a saved view",
      description:
        "Update a saved view query or metadata. Omitted fields are unchanged; pass null to clear optional parameters or description.",
      inputSchema: z.object({
        slug: viewSlugSchema,
        patch: viewUpdateSchema,
      }),
    },
    async ({ slug, patch }) => {
      scope(auth, "data:write");
      return result({
        view: unwrap(await workspace().updateView(slug, patch)),
      });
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
      return result(unwrap(await workspace().deleteView(slug)));
    },
  );

  return server;
}
