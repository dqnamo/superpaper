import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { createProjectpaperMcpServer } from "./mcp-server";

describe("Projectpaper MCP tools", () => {
  const closeables: { close(): Promise<void> }[] = [];

  afterEach(async () => {
    await Promise.all(closeables.splice(0).map((item) => item.close()));
  });

  it("advertises the generic data tools instead of record CRUD tools", async () => {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const server = createProjectpaperMcpServer({
      token: "test-token",
      clientId: "test-client",
      scopes: ["data:write"],
      extra: { userId: "test-user" },
    });
    const client = new Client({ name: "projectpaper-test", version: "0.1.0" });
    closeables.push(client, server);

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("query");
    expect(names).toContain("transact");
    expect(names).toHaveLength(10);

    for (const name of [
      "records_list",
      "records_create",
      "records_update",
      "records_delete",
      "records_link",
      "records_unlink",
    ]) {
      expect(names).not.toContain(name);
    }

    expect(
      tools.find((tool) => tool.name === "query")?.inputSchema,
    ).toMatchObject({
      required: ["query"],
    });
    expect(
      tools.find((tool) => tool.name === "transact")?.inputSchema,
    ).toMatchObject({
      required: ["operations"],
    });
    expect(
      tools.find((tool) => tool.name === "views_create")?.inputSchema,
    ).toMatchObject({
      required: ["name", "query"],
      properties: { query: { type: "object" } },
    });
    expect(
      tools.find((tool) => tool.name === "views_run")?.inputSchema,
    ).toMatchObject({
      required: ["slug"],
      properties: {
        params: { type: "object" },
        timezone: { type: "string" },
      },
    });
  });
});
