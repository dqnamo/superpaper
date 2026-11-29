import { type AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dataQueryInputSchema, dataTransactInputSchema } from "@/lib/data/spec";
import { HttpError } from "@/lib/errors";
import { requireScope } from "@/lib/oauth/token-state";
import type { Outcome } from "./workspace";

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

export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new HttpError(outcome.status, outcome.message);
  return outcome.value;
}

/**
 * The data half of lib/server/mcp-server.ts, with the same names,
 * descriptions and input schemas, answered by the caller's Workspace object
 * instead of Postgres.
 */
export function createWorkspaceMcpServer(env: Env, auth: AuthInfo | undefined) {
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

  return server;
}
