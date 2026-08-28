import { z } from "zod";
import { encryptSecret } from "../security/crypto";

const appMappingSchema = z.object({
  sourceAppId: z.string().uuid(),
  targetAppId: z.string().uuid(),
  targetAdminToken: z.string().min(1),
});

export const instantMigrationMappingSchema = z.object({
  version: z.literal(1),
  target: z.object({
    apiURI: z.url(),
    controlAppId: z.string().uuid(),
    controlAdminToken: z.string().min(1),
  }),
  dataApps: z.array(appMappingSchema).min(1),
});

export type InstantMigrationMapping = z.infer<
  typeof instantMigrationMappingSchema
>;

export type DataAppMigrationRecord = {
  id: string;
  appId?: string;
  status: string;
};

export type DataAppRemap = {
  recordId: string;
  sourceAppId: string;
  targetAppId: string;
  encryptedAdminToken: string;
};

export function parseInstantMigrationMapping(
  input: unknown,
): InstantMigrationMapping {
  const mapping = instantMigrationMappingSchema.parse(input);
  const sourceIds = new Set(mapping.dataApps.map((entry) => entry.sourceAppId));
  const targetIds = new Set(mapping.dataApps.map((entry) => entry.targetAppId));

  if (sourceIds.size !== mapping.dataApps.length) {
    throw new Error("Every source data-app ID must be unique.");
  }
  if (targetIds.size !== mapping.dataApps.length) {
    throw new Error("Every target data-app ID must be unique.");
  }
  if (
    mapping.dataApps.some((entry) => entry.sourceAppId === entry.targetAppId)
  ) {
    throw new Error("Source and target data-app IDs must differ.");
  }
  if (targetIds.has(mapping.target.controlAppId)) {
    throw new Error("The target control app cannot also be a data app.");
  }
  return mapping;
}

export function buildDataAppRemap(
  records: DataAppMigrationRecord[],
  mapping: InstantMigrationMapping,
  encryptionKey: string,
): DataAppRemap[] {
  const unusable = records.filter(
    (record) => record.status !== "ready" || !record.appId,
  );
  if (unusable.length > 0) {
    throw new Error(
      `Migration blocked: ${unusable.length} data-app record(s) are not ready.`,
    );
  }

  const bySourceId = new Map(
    mapping.dataApps.map((entry) => [entry.sourceAppId, entry]),
  );
  const sourceRecordIds = new Set(records.map((record) => record.appId));
  const missing = records.filter(
    (record) => !record.appId || !bySourceId.has(record.appId),
  );
  const extra = mapping.dataApps.filter(
    (entry) => !sourceRecordIds.has(entry.sourceAppId),
  );
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Migration mapping mismatch: ${missing.length} record(s) missing and ${extra.length} unexpected mapping(s).`,
    );
  }

  return records.map((record) => {
    const entry = bySourceId.get(record.appId as string);
    if (!entry) throw new Error("Migration mapping changed during validation.");
    return {
      recordId: record.id,
      sourceAppId: entry.sourceAppId,
      targetAppId: entry.targetAppId,
      encryptedAdminToken: encryptSecret(entry.targetAdminToken, encryptionKey),
    };
  });
}
