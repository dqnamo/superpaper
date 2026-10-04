import { describe, expect, it } from "vitest";
import { schemaSpecToSuperlayer, superlayerSchemaToSpec } from "./compiler";
import { schemaFingerprint } from "./fingerprint";
import { assertPlanCurrent } from "./plan";
import { normalizeSchemaSpec, parseSchemaSpec } from "./spec";
import { STARTER_SCHEMA } from "./starter";

describe("schema conversion", () => {
  it("round-trips the starter schema through the Superlayer representation", () => {
    expect(
      superlayerSchemaToSpec(schemaSpecToSuperlayer(STARTER_SCHEMA)),
    ).toEqual(normalizeSchemaSpec(STARTER_SCHEMA));
  });

  it("removes Superlayer system entities and links from the editable schema", () => {
    const runtime = schemaSpecToSuperlayer(STARTER_SCHEMA) as any;
    const withSystem = {
      ...runtime,
      entities: {
        ...runtime.entities,
        $users: { attrs: { email: { valueType: "string" } } },
      },
      links: {
        ...runtime.links,
        $usersFiles: {
          forward: { on: "$users", label: "$files", has: "many" },
          reverse: { on: "$files", label: "$users", has: "many" },
        },
      },
    };
    expect(superlayerSchemaToSpec(withSystem)).toEqual(
      normalizeSchemaSpec(STARTER_SCHEMA),
    );
  });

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
