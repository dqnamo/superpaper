import { createHash } from "node:crypto";
import type { SchemaSpec } from "./spec";
import { normalizeSchemaSpec } from "./spec";

export function schemaFingerprint(schema: SchemaSpec): string {
  return createHash("sha256")
    .update(JSON.stringify(normalizeSchemaSpec(schema)))
    .digest("hex");
}
