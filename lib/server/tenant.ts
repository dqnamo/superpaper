import "server-only";
import { id, init } from "@superlayer/admin";
import { schemaSpecToSuperlayer, viewsOnlySchema } from "@/lib/schema/compiler";
import { STARTER_SCHEMA } from "@/lib/schema/starter";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import {
  DATA_APP_PERMISSIONS,
  DATA_APP_PERMISSIONS_VERSION,
} from "@/lib/superlayer/data-permissions";
import {
  legacyViewQuery,
  VIEWS_ENTITY,
  VIEWS_SCHEMA_VERSION,
} from "@/lib/views/spec";
import { controlDb, HttpError } from "./control";
import { getServerEnv } from "./env";
import { platformApi } from "./platform";

const tenantPromises = new Map<string, Promise<Tenant>>();
const MAX_VIEWS = 500;
// A provisioning claim older than this is treated as abandoned (for example,
// the server crashed mid-provision) and the next request may take it over.
// Creating an app takes seconds, so this is far longer than a live attempt.
const PROVISION_LEASE_MS = 5 * 60_000;

type DataAppRecord = {
  id: string;
  userId: string;
  appId?: string;
  encryptedAdminToken?: string;
  status: string;
  error?: string;
  clientAccessVersion?: number;
  systemSchemaVersion?: number;
  provisionAttempt?: number;
  updatedAt?: Date | string;
};

export type Tenant = {
  userId: string;
  appId: string;
  adminToken: string;
};

/**
 * The account is being deleted. Once a deletion starts it only ever moves
 * forward, so nothing may use or re-provision the tenant in the meantime.
 */
export class AccountDeletingError extends HttpError {
  constructor() {
    super(410, "This account is being deleted.");
  }
}

async function findDataApp(userId: string): Promise<DataAppRecord | undefined> {
  const result = await controlDb().query({
    dataApps: { $: { where: { userId }, limit: 1 } },
  });
  return result.dataApps[0] as DataAppRecord | undefined;
}

function resolvedTenant(record: DataAppRecord): Tenant | undefined {
  if (record.status !== "ready" || !record.appId || !record.encryptedAdminToken)
    return;
  return {
    userId: record.userId,
    appId: record.appId,
    adminToken: decryptSecret(
      record.encryptedAdminToken,
      getServerEnv().DATA_APP_ENCRYPTION_KEY,
    ),
  };
}

/** Idempotently convert v1 filter-builder rows after adding the query field. */
async function migrateLegacyViews(tenant: Tenant): Promise<void> {
  const db = init({
    appId: tenant.appId,
    adminToken: tenant.adminToken,
    useDateObjects: true,
  });
  const result = await db.query({
    [VIEWS_ENTITY]: { $: { limit: MAX_VIEWS } },
  });
  const rows =
    (result as Record<string, Record<string, unknown>[]>)[VIEWS_ENTITY] ?? [];
  const transactions = rows
    .filter((row) => !row.query)
    .map((row) =>
      db.tx[VIEWS_ENTITY][String(row.id)].update({
        query: legacyViewQuery(row),
        updatedAt: new Date(),
      }),
    );
  if (transactions.length > 0) await db.transact(transactions);
}

function isLeaseExpired(record: DataAppRecord): boolean {
  if (!record.updatedAt) return true;
  const updatedAt = new Date(record.updatedAt).getTime();
  return Date.now() - updatedAt > PROVISION_LEASE_MS;
}

/**
 * Claims provisioning attempt `attempt` for a user. Each attempt has a unique
 * claim key, so when several server instances race only one transaction
 * commits and only that instance creates a data app.
 */
async function claimProvisioning(
  recordId: string,
  userId: string,
  attempt: number,
): Promise<boolean> {
  const db = controlDb();
  const now = new Date();
  try {
    await db.transact([
      db.tx.dataAppClaims[id()].update({
        claimKey: `${userId}:${attempt}`,
        createdAt: now,
      }),
      db.tx.dataApps[recordId].update({
        userId,
        status: "provisioning",
        provisionAttempt: attempt,
        error: undefined,
        createdAt: now,
        updatedAt: now,
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

async function waitForProvisioning(userId: string): Promise<Tenant> {
  for (let poll = 0; poll < 20; poll += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const current = await findDataApp(userId);
    const resolved = current && resolvedTenant(current);
    if (resolved) return resolved;
    if (current?.status === "deleting") throw new AccountDeletingError();
    if (current?.status === "error") break;
  }
  throw new HttpError(
    503,
    "Your private database is still being prepared. Try again in a moment.",
  );
}

async function provision(userId: string, email?: string): Promise<Tenant> {
  const existing = await findDataApp(userId);
  if (existing?.status === "deleting") throw new AccountDeletingError();
  const ready = existing && resolvedTenant(existing);
  if (ready) {
    const updates: Record<string, unknown> = {};
    if (existing.clientAccessVersion !== DATA_APP_PERMISSIONS_VERSION) {
      await platformApi().pushPerms(ready.appId, {
        perms: DATA_APP_PERMISSIONS,
      });
      updates.clientAccessVersion = DATA_APP_PERMISSIONS_VERSION;
    }
    if (existing.systemSchemaVersion !== VIEWS_SCHEMA_VERSION) {
      // Additive push: adds the saved-views entity to apps provisioned before
      // views existed, without overwriting anything the user has built.
      await platformApi().schemaPush(ready.appId, {
        schema: viewsOnlySchema(),
      });
      await migrateLegacyViews(ready);
      updates.systemSchemaVersion = VIEWS_SCHEMA_VERSION;
    }
    if (Object.keys(updates).length > 0) {
      await controlDb().transact(
        controlDb().tx.dataApps[existing.id].update({
          ...updates,
          updatedAt: new Date(),
        }),
      );
    }
    return ready;
  }
  if (existing?.status === "provisioning" && !isLeaseExpired(existing)) {
    return waitForProvisioning(userId);
  }

  const db = controlDb();
  const claimId = existing?.id ?? id();
  const attempt = (existing?.provisionAttempt ?? 0) + 1;
  if (!(await claimProvisioning(claimId, userId, attempt))) {
    return waitForProvisioning(userId);
  }

  try {
    const { app } = await platformApi().createApp({
      title: `Superpaper — ${email ?? userId}`,
      schema: schemaSpecToSuperlayer(STARTER_SCHEMA),
      perms: DATA_APP_PERMISSIONS,
    });
    const encryptedAdminToken = encryptSecret(
      app.adminToken,
      getServerEnv().DATA_APP_ENCRYPTION_KEY,
    );
    await db.transact(
      db.tx.dataApps[claimId].update({
        appId: app.id,
        encryptedAdminToken,
        clientAccessVersion: DATA_APP_PERMISSIONS_VERSION,
        systemSchemaVersion: VIEWS_SCHEMA_VERSION,
        status: "ready",
        error: undefined,
        updatedAt: new Date(),
      }),
    );
    return { userId, appId: app.id, adminToken: app.adminToken };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Provisioning failed.";
    await db.transact(
      db.tx.dataApps[claimId].update({
        status: "error",
        error: message,
        updatedAt: new Date(),
      }),
    );
    throw new HttpError(503, `We could not create your data app: ${message}`);
  }
}

export function ensureTenant(userId: string, email?: string): Promise<Tenant> {
  const running = tenantPromises.get(userId);
  if (running) return running;
  const promise = provision(userId, email).finally(() =>
    tenantPromises.delete(userId),
  );
  tenantPromises.set(userId, promise);
  return promise;
}

export async function resolveTenant(userId: string): Promise<Tenant> {
  const record = await findDataApp(userId);
  if (record?.status === "deleting") throw new AccountDeletingError();
  const tenant = record && resolvedTenant(record);
  if (!tenant) {
    throw new HttpError(409, "Your personal data app is not ready yet.");
  }
  return tenant;
}

/**
 * First step of deleting an account: marks the tenant so nothing uses or
 * re-provisions it, and returns the data app to delete. Refuses while a live
 * provisioning attempt could still create an app that would be left behind.
 */
export async function beginTenantDeletion(
  userId: string,
): Promise<{ appId?: string } | undefined> {
  const record = await findDataApp(userId);
  if (!record) return;
  if (record.status === "provisioning" && !isLeaseExpired(record)) {
    throw new HttpError(
      409,
      "Your private database is still being set up. Try again in a minute.",
    );
  }
  if (record.status !== "deleting") {
    await controlDb().transact(
      controlDb().tx.dataApps[record.id].update({
        status: "deleting",
        updatedAt: new Date(),
      }),
    );
  }
  return { appId: record.appId };
}

/** Last step of deleting an account: drops the tenant record and its claims. */
export async function forgetTenant(userId: string): Promise<void> {
  const record = await findDataApp(userId);
  if (!record) return;
  const db = controlDb();
  const claimKeys = Array.from(
    { length: record.provisionAttempt ?? 0 },
    (_, index) => `${userId}:${index + 1}`,
  );
  const { dataAppClaims } = claimKeys.length
    ? await db.query({
        dataAppClaims: { $: { where: { claimKey: { $in: claimKeys } } } },
      })
    : { dataAppClaims: [] };
  await db.transact([
    ...dataAppClaims.map((claim) => db.tx.dataAppClaims[claim.id].delete()),
    db.tx.dataApps[record.id].delete(),
  ]);
}

export async function tenantDb(userId: string) {
  // Every data access also applies pending additive system migrations. This
  // covers long-lived MCP tokens whose owners have not reopened the web app.
  const tenant = await ensureTenant(userId);
  return init({
    appId: tenant.appId,
    adminToken: tenant.adminToken,
    useDateObjects: true,
  });
}
