import { describe, expect, it } from "vitest";
import { schemaFingerprint } from "./fingerprint";
import { assertPlanCurrent } from "./plan";
import { parseSchemaSpec } from "./spec";
import { STARTER_SCHEMA } from "./starter";

describe("schema validation", () => {
  it("rejects duplicate fields and links to unknown entities", () => {
    const invalid = structuredClone(STARTER_SCHEMA);
    invalid.entities[0].fields.push({ ...invalid.entities[0].fields[0] });
    invalid.links[0].forward.entity = "missing";
    expect(() => parseSchemaSpec(invalid)).toThrow();
  });
});

describe("schema fingerprints and plans", () => {
  it("is stable across entity and field ordering", () => {
    const reordered = structuredClone(STARTER_SCHEMA);
    reordered.entities.reverse();
    reordered.entities.forEach((entity) => {
      entity.fields.reverse();
    });
    expect(schemaFingerprint(reordered)).toBe(
      schemaFingerprint(STARTER_SCHEMA),
    );
  });

  it("rejects expired and fingerprint-stale plans", () => {
    expect(() =>
      assertPlanCurrent(
        { expiresAt: 99, baseFingerprint: "same" },
        "same",
        100,
      ),
    ).toThrow(/expired/);
    expect(() =>
      assertPlanCurrent({ expiresAt: 101, baseFingerprint: "old" }, "new", 100),
    ).toThrow(/changed/);
    expect(() =>
      assertPlanCurrent(
        { expiresAt: 101, baseFingerprint: "same" },
        "same",
        100,
      ),
    ).not.toThrow();
  });
});
