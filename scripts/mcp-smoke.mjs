import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const endpoint =
  process.env.MCP_ENDPOINT ?? "https://projectpaper-hyperaide.vercel.app/mcp";
const accessToken = process.env.MCP_ACCESS_TOKEN;

if (!accessToken) {
  throw new Error("MCP_ACCESS_TOKEN is required.");
}

function readJson(result) {
  if (result.isError) {
    throw new Error(`MCP tool failed: ${JSON.stringify(result.content)}`);
  }
  const text = result.content.find((item) => item.type === "text")?.text;
  if (!text) throw new Error("MCP tool returned no JSON text content.");
  return JSON.parse(text);
}

const client = new Client({ name: "projectpaper-smoke", version: "0.1.0" });
const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
  authProvider: { token: async () => accessToken },
});

const temporaryField = `mcpSmoke${Date.now()}`;
let originalSchema;
let createdRecordId;
let schemaChanged = false;

try {
  await client.connect(transport);

  const { tools } = await client.listTools();
  const expectedTools = [
    "schema_get",
    "schema_plan",
    "schema_apply",
    "records_list",
    "records_create",
    "records_update",
    "records_delete",
    "records_link",
    "records_unlink",
  ];
  const toolNames = new Set(tools.map((tool) => tool.name));
  for (const name of expectedTools) {
    if (!toolNames.has(name)) throw new Error(`Missing MCP tool: ${name}`);
  }

  const schemaResult = readJson(
    await client.callTool({ name: "schema_get", arguments: {} }),
  );
  originalSchema = schemaResult.schema;
  const proposedSchema = structuredClone(originalSchema);
  const notes = proposedSchema.entities.find(
    (entity) => entity.name === "notes",
  );
  if (!notes) throw new Error("Starter notes entity was not found.");
  notes.fields.push({
    name: temporaryField,
    type: "string",
    optional: true,
    indexed: false,
    unique: false,
  });

  const planResult = readJson(
    await client.callTool({
      name: "schema_plan",
      arguments: { schema: proposedSchema },
    }),
  );
  await client.callTool({
    name: "schema_apply",
    arguments: { planId: planResult.plan.id },
  });
  schemaChanged = true;

  const now = new Date().toISOString();
  const title = `MCP smoke ${now}`;
  const created = readJson(
    await client.callTool({
      name: "records_create",
      arguments: {
        entity: "notes",
        data: {
          title,
          body: "created",
          createdAt: now,
          updatedAt: now,
          [temporaryField]: "verified",
        },
      },
    }),
  );
  createdRecordId = created.id;

  await client.callTool({
    name: "records_update",
    arguments: {
      entity: "notes",
      id: createdRecordId,
      data: { body: "updated", updatedAt: new Date().toISOString() },
    },
  });

  const listed = readJson(
    await client.callTool({
      name: "records_list",
      arguments: {
        entity: "notes",
        limit: 50,
        filters: [{ field: "title", operator: "eq", value: title }],
      },
    }),
  );
  if (!listed.records.some((record) => record.id === createdRecordId)) {
    throw new Error("Created record was not returned by records_list.");
  }

  await client.callTool({
    name: "records_delete",
    arguments: { entity: "notes", id: createdRecordId, confirm: true },
  });
  createdRecordId = undefined;

  console.log(
    `Projectpaper MCP smoke passed: ${expectedTools.length} tools, schema migration, and record CRUD.`,
  );
} finally {
  if (createdRecordId) {
    await client
      .callTool({
        name: "records_delete",
        arguments: { entity: "notes", id: createdRecordId, confirm: true },
      })
      .catch(() => undefined);
  }
  if (schemaChanged && originalSchema) {
    const cleanupPlan = readJson(
      await client.callTool({
        name: "schema_plan",
        arguments: { schema: originalSchema },
      }),
    );
    await client.callTool({
      name: "schema_apply",
      arguments: { planId: cleanupPlan.plan.id },
    });
  }
  await client.close();
}
