import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runBackup } from "../src/backups";
import { api, NOW, signIn } from "./helpers";

const admin = { authorization: "Bearer test-admin-secret" };

async function addTag(token: string, name: string) {
  return api("/api/entities/tags", {
    method: "POST",
    token,
    body: { data: { name, createdAt: NOW } },
  });
}

describe("backups", () => {
  it("saves every workspace and the account tables to R2", async () => {
    const { token, user } = await signIn();
    await addTag(token, "kept");
    const result = await api("/admin/backup", {
      method: "POST",
      headers: admin,
    });
    expect(result.status).toBe(200);
    expect(result.body.failed).toEqual([]);
    const day = result.body.day;
    const saved = await env.BACKUPS?.get(`${day}/workspaces/${user.id}.json`);
    const snapshot = (await saved?.json()) as any;
    expect(snapshot.userId).toBe(user.id);
    expect(snapshot.records.map((r: any) => r.data.name)).toEqual(["kept"]);
    const control = (await (
      await env.BACKUPS?.get(`${day}/control.json`)
    )?.json()) as any;
    expect(control.users.some((row: any) => row.id === user.id)).toBe(true);
    expect(control.auth_codes).toBeUndefined();
    const days = await api("/admin/backups", { headers: admin });
    expect(days.body.days).toContain(day);
  });

  it("restores a workspace from a nightly backup", async () => {
    const { token, user } = await signIn();
    await addTag(token, "before");
    const { body } = await api("/admin/backup", {
      method: "POST",
      headers: admin,
    });
    await addTag(token, "after");
    const restored = await api("/admin/restore/backup", {
      method: "POST",
      headers: admin,
      body: { userId: user.id, day: body.day },
    });
    expect(restored.status).toBe(200);
    const tags = await api("/api/entities/tags", { token });
    expect(tags.body.records.map((r: any) => r.name)).toEqual(["before"]);
    const missing = await api("/admin/restore/backup", {
      method: "POST",
      headers: admin,
      body: { userId: user.id, day: "2001-01-01" },
    });
    expect(missing.status).toBe(404);
  });

  it("deletes backups older than 90 days", async () => {
    await env.BACKUPS?.put("2001-01-01/control.json", "{}");
    await env.BACKUPS?.put("2001-01-01/workspaces/x.json", "{}");
    const result = await runBackup(env);
    expect(result.pruned).toBeGreaterThanOrEqual(2);
    expect(await env.BACKUPS?.get("2001-01-01/control.json")).toBeNull();
  });

  it("needs the admin secret", async () => {
    for (const [method, path] of [
      ["POST", "/admin/backup"],
      ["GET", "/admin/backups"],
      ["POST", "/admin/restore/workspace"],
      ["POST", "/admin/restore/backup"],
    ]) {
      const body = method === "GET" ? undefined : {};
      expect((await api(path, { method, body })).status).toBe(401);
    }
  });
});

describe("workspace summary", () => {
  it("reports counts and a digest", async () => {
    const { token, user } = await signIn();
    await addTag(token, "x");
    const summary = await api(`/admin/workspace/${user.id}`, {
      headers: admin,
    });
    expect(summary.body).toMatchObject({ records: 1, links: 0, views: 0 });
    expect(summary.body.digest).toMatch(/^[0-9a-f]{64}$/);
    expect((await api(`/admin/workspace/${user.id}`)).status).toBe(401);
  });
});
