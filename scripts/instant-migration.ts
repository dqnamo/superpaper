import { readFileSync, statSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { init } from "@instantdb/admin";
import {
  buildDataAppRemap,
  type DataAppMigrationRecord,
  parseInstantMigrationMapping,
} from "../lib/migration/instant-mapping";

const INSTANT_CLOUD_API = "https://api.instantdb.com";

function readEnvFile(path: string): void {
  const source = readFileSync(path, "utf8");
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match || process.env[match[1]]) continue;
    const raw = match[2].trim();
    const quoted = raw.match(/^(["'])(.*)\1$/);
    process.env[match[1]] = quoted ? quoted[2] : raw;
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function assertPrivateFile(path: string): void {
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `${path} contains admin tokens and must be private. Run: chmod 600 ${path}`,
    );
  }
}

function writePrivateJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
}

async function queryDataApps(config: {
  apiURI: string;
  appId: string;
  adminToken: string;
}): Promise<DataAppMigrationRecord[]> {
  const db = init({ ...config, useDateObjects: true });
  const result = await db.query({ dataApps: {} });
  return result.dataApps as DataAppMigrationRecord[];
}

async function inventory(outputPath?: string): Promise<void> {
  const apiURI = process.env.INSTANT_API_URI ?? INSTANT_CLOUD_API;
  const appId = requiredEnv("NEXT_PUBLIC_INSTANT_APP_ID");
  const records = await queryDataApps({
    apiURI,
    appId,
    adminToken: requiredEnv("INSTANT_APP_ADMIN_TOKEN"),
  });
  const counts = records.reduce<Record<string, number>>((summary, record) => {
    summary[record.status] = (summary[record.status] ?? 0) + 1;
    return summary;
  }, {});
  const result = {
    generatedAt: new Date().toISOString(),
    source: { apiURI, controlAppId: appId },
    dataApps: records.map((record) => ({
      recordId: record.id,
      sourceAppId: record.appId ?? null,
      status: record.status,
    })),
    counts,
  };

  if (outputPath) {
    writePrivateJson(outputPath, result);
    console.log(`Wrote redacted inventory for ${records.length} data app(s).`);
    return;
  }
  console.log(JSON.stringify(result, null, 2));
}

async function remap(options: {
  mappingPath?: string;
  apply: boolean;
  backupSha256?: string;
  confirmAppCount?: string;
}): Promise<void> {
  if (!options.mappingPath) throw new Error("--mapping is required.");
  assertPrivateFile(options.mappingPath);
  const mapping = parseInstantMigrationMapping(
    JSON.parse(readFileSync(options.mappingPath, "utf8")),
  );
  const records = await queryDataApps({
    apiURI: mapping.target.apiURI,
    appId: mapping.target.controlAppId,
    adminToken: mapping.target.controlAdminToken,
  });
  const changes = buildDataAppRemap(
    records,
    mapping,
    requiredEnv("DATA_APP_ENCRYPTION_KEY"),
  );

  console.log(
    JSON.stringify(
      {
        mode: options.apply ? "apply" : "dry-run",
        targetApiURI: mapping.target.apiURI,
        targetControlAppId: mapping.target.controlAppId,
        changes: changes.map((change) => ({
          recordId: change.recordId,
          sourceAppId: change.sourceAppId,
          targetAppId: change.targetAppId,
        })),
      },
      null,
      2,
    ),
  );

  if (!options.apply) {
    console.log("Dry run only. Add --apply with both confirmation flags.");
    return;
  }
  if (!options.backupSha256?.match(/^[a-f0-9]{64}$/i)) {
    throw new Error("--backup-sha256 must contain the verified backup hash.");
  }
  if (Number(options.confirmAppCount) !== changes.length) {
    throw new Error(`--confirm-app-count must equal ${changes.length}.`);
  }

  const db = init({
    apiURI: mapping.target.apiURI,
    appId: mapping.target.controlAppId,
    adminToken: mapping.target.controlAdminToken,
  });
  await db.transact(
    changes.map((change) =>
      db.tx.dataApps[change.recordId].update({
        appId: change.targetAppId,
        encryptedAdminToken: change.encryptedAdminToken,
        updatedAt: new Date(),
      }),
    ),
  );

  const after = await queryDataApps({
    apiURI: mapping.target.apiURI,
    appId: mapping.target.controlAppId,
    adminToken: mapping.target.controlAdminToken,
  });
  const expected = new Set(changes.map((change) => change.targetAppId));
  if (
    after.length !== changes.length ||
    after.some((record) => !record.appId || !expected.has(record.appId))
  ) {
    throw new Error(
      "Post-write verification failed. Keep maintenance mode on.",
    );
  }
  console.log(`Remapped and verified ${changes.length} data app(s).`);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: "string", default: ".env.local" },
    out: { type: "string" },
    mapping: { type: "string" },
    apply: { type: "boolean", default: false },
    "backup-sha256": { type: "string" },
    "confirm-app-count": { type: "string" },
  },
});

if (values.env) readEnvFile(values.env);
const command = positionals[0];
if (command === "inventory") {
  await inventory(values.out);
} else if (command === "remap") {
  await remap({
    mappingPath: values.mapping,
    apply: values.apply,
    backupSha256: values["backup-sha256"],
    confirmAppCount: values["confirm-app-count"],
  });
} else {
  throw new Error("Usage: instant:migrate <inventory|remap> [options]");
}
