import { expect, test } from "@playwright/test";
import { id, init } from "@superlayer/admin";
import { PlatformApi } from "@superlayer/platform";
import { schemaSpecToSuperlayer } from "../../lib/schema/compiler";
import { STARTER_SCHEMA } from "../../lib/schema/starter";
import { DATA_APP_PERMISSIONS } from "../../lib/superlayer/data-permissions";

test("the authenticated browser client can query and transact directly", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One browser is sufficient.");
  test.skip(
    !process.env.SUPERLAYER_PLATFORM_TOKEN ||
      process.env.SUPERLAYER_PLATFORM_TOKEN === "e2e",
    "Requires a real Superlayer platform token.",
  );
  test.setTimeout(60_000);

  const probeTitle = `Browser local-first probe ${Date.now()}`;
  let appId: string;
  let refreshToken: string;
  let findSynced: () => Promise<string | undefined>;
  let deleteSynced: (recordId: string) => Promise<void>;
  let cleanup = async () => {};
  const productionEmail = process.env.PRODUCTION_SMOKE_USER_EMAIL;

  if (productionEmail) {
    const origin = "https://projectpaper-hyperaide.vercel.app";
    const controlAppId = process.env.NEXT_PUBLIC_SUPERLAYER_APP_ID;
    const controlAdminToken = process.env.SUPERLAYER_APP_ADMIN_TOKEN;
    if (!controlAppId || !controlAdminToken) {
      throw new Error("Control Superlayer credentials are required.");
    }
    const control = init({
      appId: controlAppId,
      adminToken: controlAdminToken,
    });
    const controlToken = await control.auth.createToken({
      email: productionEmail,
    });
    const sessionResponse = await fetch(`${origin}/api/data-session`, {
      method: "POST",
      headers: { authorization: `Bearer ${controlToken}` },
    });
    expect(sessionResponse.ok).toBe(true);
    const session = (await sessionResponse.json()) as {
      appId: string;
      refreshToken: string;
    };
    appId = session.appId;
    refreshToken = session.refreshToken;
    findSynced = async () => {
      const response = await fetch(`${origin}/api/entities/notes?limit=100`, {
        headers: { authorization: `Bearer ${controlToken}` },
      });
      if (!response.ok)
        throw new Error(`Record check failed: ${response.status}`);
      const body = (await response.json()) as {
        records: Array<{ id: string; title?: string }>;
      };
      return body.records.find((record) => record.title === probeTitle)?.id;
    };
    deleteSynced = async (recordId) => {
      const response = await fetch(`${origin}/api/entities/notes`, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${controlToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ id: recordId, confirm: true }),
      });
      if (!response.ok)
        throw new Error(`Record cleanup failed: ${response.status}`);
    };
  } else {
    // Superlayer has no temporary apps, so provision a real one and delete it.
    const platform = new PlatformApi({
      auth: { token: process.env.SUPERLAYER_PLATFORM_TOKEN ?? "" },
    });
    const { app } = await platform.createApp({
      title: "projectpaper-browser-client",
      schema: schemaSpecToSuperlayer(STARTER_SCHEMA),
      perms: DATA_APP_PERMISSIONS,
    });
    cleanup = async () => {
      await platform.deleteApp(app.id);
    };
    const admin = init({ appId: app.id, adminToken: app.adminToken });
    appId = app.id;
    refreshToken = await admin.auth.createToken({
      email: `browser-${id()}@projectpaper.test`,
    });
    findSynced = async () => {
      const result = await admin.query({ notes: {} });
      return result.notes.find((note) => note.title === probeTitle)?.id;
    };
    deleteSynced = async (recordId) => {
      await admin.transact(admin.tx.notes[recordId].delete());
    };
  }

  const params = new URLSearchParams({
    view: "client",
    appId,
    refreshToken,
    probeTitle,
  });

  try {
    await page.goto(`/e2e-test?${params}`);
    await expect(page.getByText("Superlayer client CRUD passed")).toBeVisible({
      timeout: 45_000,
    });
    let syncedId: string | undefined;
    await expect
      .poll(
        async () => {
          syncedId = await findSynced();
          return syncedId ? 1 : 0;
        },
        { timeout: 20_000 },
      )
      .toBe(1);
    if (syncedId) await deleteSynced(syncedId);
  } finally {
    await cleanup();
  }
});
