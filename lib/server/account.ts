import "server-only";
import { SuperlayerAPIError } from "@superlayer/admin";
import { controlDb } from "./control";
import { platformApi } from "./platform";
import { beginTenantDeletion, forgetTenant } from "./tenant";

// Rows deleted per transaction. Each OAuth refresh leaves an access token, a
// refresh token, and a reuse marker behind, so an account with a long-lived
// MCP connection can own thousands of control-app rows.
const BATCH = 100;

type Row = { id: string };

/**
 * Permanently deletes an account: the private data app, every control-app
 * record that belongs to the person, and finally their sign-in.
 *
 * The tenant is marked as deleting before anything is destroyed, and every
 * step can be repeated, so a deletion that stops part way is finished by
 * running it again. `/api/data-session` does that the next time the person
 * opens the app; until then the account cannot be used or re-provisioned.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const tenant = await beginTenantDeletion(userId);
  if (tenant?.appId) await deleteDataApp(tenant.appId);
  await deleteOwnedRows(userId);
  // The sign-in goes last: while it exists, the person can retry.
  await controlDb().auth.deleteUser({ id: userId });
  await forgetTenant(userId);
}

async function deleteDataApp(appId: string) {
  try {
    // Superlayer purges the app's data after its deletion grace period.
    await platformApi().deleteApp(appId);
  } catch (error) {
    // An earlier, interrupted attempt already deleted it. Superlayer reports
    // that as a 400 `record-not-found` for the app.
    if (
      error instanceof SuperlayerAPIError &&
      error.body?.type === "record-not-found"
    )
      return;
    throw error;
  }
}

/** Deletes rows page by page until `load` comes back short. */
async function drain<T extends Row>(
  load: () => Promise<T[]>,
  remove: (rows: T[]) => Promise<unknown>,
) {
  for (;;) {
    const rows = await load();
    if (rows.length > 0) await remove(rows);
    if (rows.length < BATCH) return;
  }
}

async function deleteOwnedRows(userId: string) {
  const db = controlDb();
  const page = { where: { userId }, limit: BATCH };

  await drain(
    async () => (await db.query({ apiKeys: { $: page } })).apiKeys,
    (rows) => db.transact(rows.map((row) => db.tx.apiKeys[row.id].delete())),
  );
  await drain(
    async () => (await db.query({ schemaPlans: { $: page } })).schemaPlans,
    (rows) =>
      db.transact(rows.map((row) => db.tx.schemaPlans[row.id].delete())),
  );
  await drain(
    async () => (await db.query({ oauthGrants: { $: page } })).oauthGrants,
    (rows) =>
      db.transact(rows.map((row) => db.tx.oauthGrants[row.id].delete())),
  );
  await drain(
    async () =>
      (await db.query({ oauthAccessTokens: { $: page } })).oauthAccessTokens,
    (rows) =>
      db.transact(rows.map((row) => db.tx.oauthAccessTokens[row.id].delete())),
  );
  // Codes and refresh tokens each record their one-time use under the same
  // hash, so those markers go in the same transaction.
  await drain(
    async () => (await db.query({ oauthCodes: { $: page } })).oauthCodes,
    async (codes) => {
      const { oauthCodeUses } = await db.query({
        oauthCodeUses: {
          $: {
            where: { codeHash: { $in: codes.map((code) => code.codeHash) } },
          },
        },
      });
      await db.transact([
        ...oauthCodeUses.map((use) => db.tx.oauthCodeUses[use.id].delete()),
        ...codes.map((code) => db.tx.oauthCodes[code.id].delete()),
      ]);
    },
  );
  await drain(
    async () =>
      (await db.query({ oauthRefreshTokens: { $: page } })).oauthRefreshTokens,
    async (tokens) => {
      const { oauthRefreshUses } = await db.query({
        oauthRefreshUses: {
          $: {
            where: {
              tokenHash: { $in: tokens.map((token) => token.tokenHash) },
            },
          },
        },
      });
      await db.transact([
        ...oauthRefreshUses.map((use) =>
          db.tx.oauthRefreshUses[use.id].delete(),
        ),
        ...tokens.map((token) => db.tx.oauthRefreshTokens[token.id].delete()),
      ]);
    },
  );
}
