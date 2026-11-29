import { describe, expect, it } from "vitest";
import { api, NOW, signIn } from "./helpers";

const noteData = (title: string) => ({
  title,
  createdAt: NOW,
  updatedAt: NOW,
});

describe("REST records", () => {
  it("creates, lists, updates, links and deletes", async () => {
    const { token } = await signIn();
    const created = await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: noteData("First") },
    });
    expect(created.status).toBe(201);
    const tag = await api("/api/entities/tags", {
      method: "POST",
      token,
      body: { data: { name: "t", createdAt: NOW } },
    });
    const linked = await api("/api/links", {
      method: "POST",
      token,
      body: {
        entity: "notes",
        id: created.body.id,
        label: "tags",
        targetIds: [tag.body.id],
      },
    });
    expect(linked.status).toBe(200);

    await api("/api/entities/notes", {
      method: "PATCH",
      token,
      body: { id: created.body.id, data: { body: "Hello" } },
    });
    const listed = await api("/api/entities/notes", { token });
    expect(listed.body.records).toEqual([
      expect.objectContaining({
        id: created.body.id,
        title: "First",
        body: "Hello",
        tags: [expect.objectContaining({ id: tag.body.id })],
      }),
    ]);

    const unconfirmed = await api("/api/entities/notes", {
      method: "DELETE",
      token,
      body: { id: created.body.id },
    });
    expect(unconfirmed.status).toBe(400);
    await api("/api/entities/notes", {
      method: "DELETE",
      token,
      body: { id: created.body.id, confirm: true },
    });
    expect((await api("/api/entities/notes", { token })).body.records).toEqual(
      [],
    );
  });

  it("filters, sorts and pages", async () => {
    const { token } = await signIn();
    for (const status of ["todo", "done", "todo"]) {
      await api("/api/entities/tasks", {
        method: "POST",
        token,
        body: {
          data: { title: status, status, createdAt: NOW, updatedAt: NOW },
        },
      });
    }
    const filters = JSON.stringify([
      { field: "status", operator: "eq", value: "todo" },
    ]);
    const todo = await api(
      `/api/entities/tasks?filters=${encodeURIComponent(filters)}&limit=1`,
      { token },
    );
    expect(todo.status).toBe(200);
    expect(todo.body.records).toHaveLength(1);
    expect(todo.body.limit).toBe(1);
    const bad = await api("/api/entities/tasks?filters=nope", { token });
    expect(bad.status).toBe(400);
  });

  it("validates payloads against the schema", async () => {
    const { token } = await signIn();
    const missing = await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: {} },
    });
    expect(missing.status).toBe(400);
    const unknown = await api("/api/entities/nope", { token });
    expect(unknown.status).toBe(400);
    expect((await api("/api/entities/notes")).status).toBe(401);
  });
});

describe("schema plans", () => {
  async function plan(token: string, schema: unknown, renames?: unknown) {
    return api("/api/schema/plan", {
      method: "POST",
      token,
      body: { schema, renames },
    });
  }

  it("adds, renames and drops fields, moving data", async () => {
    const { token } = await signIn();
    const note = await api("/api/entities/notes", {
      method: "POST",
      token,
      body: { data: { ...noteData("Moved"), body: "kept" } },
    });
    const { schema } = (await api("/api/schema", { token })).body;
    const notes = schema.entities.find(
      (entity: any) => entity.name === "notes",
    );
    notes.fields = notes.fields.map((field: any) =>
      field.name === "body" ? { ...field, name: "content" } : field,
    );
    const planned = await plan(token, schema, [
      { from: "notes.body", to: "notes.content" },
    ]);
    expect(planned.status).toBe(200);
    expect(planned.body.plan.steps.join(" ")).toMatch(/body.*content/);
    const applied = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: planned.body.plan.id },
    });
    expect(applied.status).toBe(200);
    const listed = await api("/api/entities/notes", { token });
    expect(listed.body.records[0]).toMatchObject({
      id: note.body.id,
      content: "kept",
    });
    expect(listed.body.records[0].body).toBeUndefined();

    // A plan can only be applied once, and only against its base schema.
    const again = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: planned.body.plan.id },
    });
    expect(again.status).toBe(409);
  });

  it("rejects stale plans", async () => {
    const { token } = await signIn();
    const { schema } = (await api("/api/schema", { token })).body;
    const withX = structuredClone(schema);
    withX.entities[0].fields.push({
      name: "x",
      type: "string",
      optional: true,
      indexed: false,
      unique: false,
    });
    const withY = structuredClone(schema);
    withY.entities[0].fields.push({
      name: "y",
      type: "string",
      optional: true,
      indexed: false,
      unique: false,
    });
    const first = await plan(token, withX);
    const second = await plan(token, withY);
    await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: first.body.plan.id },
    });
    const stale = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: second.body.plan.id },
    });
    expect(stale.status).toBe(409);
  });

  it("refuses a tightened rule that existing records break, changing nothing", async () => {
    const { token } = await signIn();
    for (const title of ["same", "same"]) {
      await api("/api/entities/notes", {
        method: "POST",
        token,
        body: { data: noteData(title) },
      });
    }
    const { schema } = (await api("/api/schema", { token })).body;
    const notes = schema.entities.find(
      (entity: any) => entity.name === "notes",
    );
    const title = notes.fields.find((field: any) => field.name === "title");
    title.unique = true;
    title.indexed = true;
    const planned = await plan(token, schema);
    const applied = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: planned.body.plan.id },
    });
    expect(applied.status).toBe(409);
    expect(applied.body.details.join(" ")).toMatch(/duplicate/);
    const live = (await api("/api/schema", { token })).body.schema;
    expect(
      live.entities
        .find((entity: any) => entity.name === "notes")
        .fields.find((field: any) => field.name === "title").unique,
    ).toBe(false);
  });

  it("deletes an entity's records with it", async () => {
    const { token } = await signIn();
    await api("/api/entities/tags", {
      method: "POST",
      token,
      body: { data: { name: "gone", createdAt: NOW } },
    });
    const { schema } = (await api("/api/schema", { token })).body;
    schema.entities = schema.entities.filter(
      (entity: any) => entity.name !== "tags",
    );
    schema.links = schema.links.filter(
      (link: any) =>
        link.forward.entity !== "tags" && link.reverse.entity !== "tags",
    );
    const planned = await plan(token, schema);
    expect(planned.body.plan.destructive).toBe(true);
    const applied = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: planned.body.plan.id },
    });
    expect(applied.status).toBe(200);
    expect((await api("/api/entities/tags", { token })).status).toBe(400);
  });

  it("explains invalid proposals", async () => {
    const { token } = await signIn();
    const result = await plan(token, { entities: "nope" });
    expect(result.status).toBe(400);
    const missing = await api("/api/schema/apply", {
      method: "POST",
      token,
      body: { planId: crypto.randomUUID() },
    });
    expect(missing.status).toBe(404);
  });
});

describe("routing", () => {
  it("answers unknown paths and health checks", async () => {
    expect((await api("/nope")).status).toBe(404);
    expect((await api("/health")).body).toBe("OK");
  });

  it("serves OAuth metadata for the app's origin", async () => {
    const server = await api("/.well-known/oauth-authorization-server");
    expect(server.body.issuer).toBe("https://superpaper.test");
    expect(server.body.token_endpoint).toBe(
      "https://superpaper.test/oauth/token",
    );
    const resource = await api("/.well-known/oauth-protected-resource/mcp");
    expect(resource.body.resource).toBe("https://superpaper.test/mcp");
  });
});
