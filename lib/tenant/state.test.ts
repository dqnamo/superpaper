import { describe, expect, it } from "vitest";
import { tenantRecordState } from "./state";

describe("tenant resolution", () => {
  it("only resolves records with both protected credentials", () => {
    expect(tenantRecordState()).toBe("missing");
    expect(tenantRecordState({ status: "provisioning" })).toBe("provisioning");
    expect(tenantRecordState({ status: "ready", appId: "app" })).toBe(
      "provisioning",
    );
    expect(
      tenantRecordState({
        status: "ready",
        appId: "app",
        encryptedAdminToken: "secret",
      }),
    ).toBe("ready");
    expect(tenantRecordState({ status: "error" })).toBe("error");
  });
});
