import { createHash } from "node:crypto";
import type { SchemaSpec } from "./spec";
import { normalizeSchemaSpec } from "./spec";

/** JSON with object keys sorted, so key order (e.g. after jsonb) can't matter. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function schemaFingerprint(schema: SchemaSpec): string {
  return createHash("sha256")
    .update(stableStringify(normalizeSchemaSpec(schema)))
    .digest("hex");
}
