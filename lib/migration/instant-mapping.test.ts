import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret } from "../security/crypto";
import {
  buildDataAppRemap,
  parseInstantMigrationMapping,
} from "./instant-mapping";

const sourceAppId = "11111111-1111-4111-8111-111111111111";
const targetAppId = "22222222-2222-4222-8222-222222222222";

function mapping() {
  return parseInstantMigrationMapping({
    version: 1,
    target: {
      apiURI: "https://db-api.example.com",
      controlAppId: "33333333-3333-4333-8333-333333333333",
      controlAdminToken: "control-secret",
    },
    dataApps: [{ sourceAppId, targetAppId, targetAdminToken: "tenant-secret" }],
  });
}

describe("Instant migration mapping", () => {
  it("encrypts each replacement admin token", () => {
    const key = randomBytes(32).toString("base64");
    const [change] = buildDataAppRemap(
      [{ id: "record-1", appId: sourceAppId, status: "ready" }],
      mapping(),
      key,
    );

    expect(change.targetAppId).toBe(targetAppId);
    expect(decryptSecret(change.encryptedAdminToken, key)).toBe(
      "tenant-secret",
    );
  });

  it("blocks incomplete mappings", () => {
    expect(() =>
      buildDataAppRemap(
        [
          {
            id: "record-1",
            appId: "44444444-4444-4444-8444-444444444444",
            status: "ready",
          },
        ],
        mapping(),
        randomBytes(32).toString("base64"),
      ),
    ).toThrow("mapping mismatch");
  });

  it("blocks records that are not ready", () => {
    expect(() =>
      buildDataAppRemap(
        [{ id: "record-1", appId: sourceAppId, status: "provisioning" }],
        mapping(),
        randomBytes(32).toString("base64"),
      ),
    ).toThrow("not ready");
  });
});
