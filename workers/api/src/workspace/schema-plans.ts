import { HttpError } from "@/lib/errors";
import {
  describeChange,
  diffSchemas,
  isDestructive,
  type SchemaChange,
} from "@/lib/schema/diff";
import { schemaFingerprint } from "@/lib/schema/fingerprint";
import { assertPlanCurrent } from "@/lib/schema/plan";
import {
  type FieldSpec,
  parseSchemaSpec,
  renameSpecSchema,
  type SchemaPlan,
  type SchemaSpec,
} from "@/lib/schema/spec";

/**
 * Schema plans and migrations, as in the Postgres schema service, against
 * one workspace's SQLite. Applying a plan runs inside Workspace.write, so it
 * is one transaction with the schema change and every data change it needs.
 */

const PLAN_TTL_MS = 10 * 60 * 1000;

function planChanges(
  current: SchemaSpec,
  proposed: SchemaSpec,
  renames: SchemaPlan["renames"],
): SchemaChange[] {
  try {
    return diffSchemas(current, proposed, renames);
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid schema change.",
    );
  }
}

function parseProposal(input: unknown) {
  try {
    return parseSchemaSpec(input);
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Invalid schema.",
    );
  }
}

export function createSchemaPlan(
  sql: SqlStorage,
  current: SchemaSpec,
  input: unknown,
  renameInput: unknown = [],
  now = Date.now(),
): SchemaPlan {
  const proposedSchema = parseProposal(input);
  const parsedRenames = renameSpecSchema.safeParse(renameInput ?? []);
  if (!parsedRenames.success) throw new HttpError(400, "Invalid renames.");
  const renames = parsedRenames.data;
  const changes = planChanges(current, proposedSchema, renames);
  const plan: SchemaPlan = {
    id: crypto.randomUUID(),
    baseFingerprint: schemaFingerprint(current),
    proposedSchema,
    steps: changes.map(describeChange),
    destructive: changes.some(isDestructive),
    renames,
    expiresAt: now + PLAN_TTL_MS,
  };
  // Expired plans can never be applied; drop them as new ones arrive.
  sql.exec("delete from schema_plans where expires_at <= ?", now);
  sql.exec(
    `insert into schema_plans (id, base_fingerprint, proposed_schema, renames,
       steps, destructive, expires_at, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?)`,
    plan.id,
    plan.baseFingerprint,
    JSON.stringify(proposedSchema),
    JSON.stringify(renames),
    JSON.stringify(plan.steps),
    plan.destructive ? 1 : 0,
    plan.expiresAt,
    now,
  );
  return plan;
}

type StoredPlan = {
  id: string;
  base_fingerprint: string;
  proposed_schema: string;
  renames: string;
  expires_at: number;
  applied_at: number | null;
};

/** Applies a plan; returns the new schema for the caller to store. */
export function applySchemaPlan(
  sql: SqlStorage,
  current: SchemaSpec,
  planId: string,
  now = Date.now(),
): SchemaSpec {
  const stored = sql
    .exec<StoredPlan>(
      `select id, base_fingerprint, proposed_schema, renames, expires_at, applied_at
       from schema_plans where id = ?`,
      planId,
    )
    .toArray()[0];
  if (!stored) throw new HttpError(404, "Schema plan not found.");
  if (stored.applied_at)
    throw new HttpError(409, "This schema plan has already been applied.");
  try {
    assertPlanCurrent(
      {
        expiresAt: stored.expires_at,
        baseFingerprint: stored.base_fingerprint,
      },
      schemaFingerprint(current),
      now,
    );
  } catch (error) {
    throw new HttpError(
      409,
      error instanceof Error ? error.message : "Schema plan is stale.",
    );
  }
  const proposed = parseSchemaSpec(JSON.parse(stored.proposed_schema));
  const renames = renameSpecSchema.parse(JSON.parse(stored.renames));
  const changes = planChanges(current, proposed, renames);
  migrateData(sql, changes, now);
  validateData(sql, proposed, changes);
  sql.exec("update schema_plans set applied_at = ? where id = ?", now, planId);
  return proposed;
}

function recordsOf(sql: SqlStorage, entity: string) {
  return sql
    .exec<{ id: string; data: string }>(
      "select id, data from records where entity = ?",
      entity,
    )
    .toArray()
    .map((row) => ({
      id: row.id,
      data: JSON.parse(row.data) as Record<string, unknown>,
    }));
}

function writeData(
  sql: SqlStorage,
  id: string,
  data: Record<string, unknown>,
  now: number,
) {
  sql.exec(
    "update records set data = ?, updated_at = ? where id = ?",
    JSON.stringify(data),
    now,
    id,
  );
}

/** Moves and drops stored values so they match the new schema. */
function migrateData(sql: SqlStorage, changes: SchemaChange[], now: number) {
  // Renames first, all at once per entity, so swaps (a→b, b→a) work.
  const renamesByEntity = new Map<string, { from: string; to: string }[]>();
  for (const change of changes) {
    if (change.type !== "rename-field") continue;
    renamesByEntity.set(change.entity, [
      ...(renamesByEntity.get(change.entity) ?? []),
      { from: change.from, to: change.to },
    ]);
  }
  for (const [entity, renames] of renamesByEntity) {
    for (const row of recordsOf(sql, entity)) {
      const next = { ...row.data };
      for (const { from } of renames) delete next[from];
      for (const { from, to } of renames) {
        if (row.data[from] !== undefined) next[to] = row.data[from];
      }
      writeData(sql, row.id, next, now);
    }
  }
  for (const change of changes) {
    switch (change.type) {
      case "delete-entity":
        // Links go with their records (foreign keys).
        sql.exec("delete from records where entity = ?", change.entity);
        break;
      case "delete-field":
        for (const row of recordsOf(sql, change.entity)) {
          if (!Object.hasOwn(row.data, change.field)) continue;
          const next = { ...row.data };
          delete next[change.field];
          writeData(sql, row.id, next, now);
        }
        break;
      case "delete-link":
        sql.exec("delete from record_links where link = ?", change.link.name);
        break;
      case "change-link":
        if (
          change.from.forward.entity !== change.to.forward.entity ||
          change.from.reverse.entity !== change.to.reverse.entity
        ) {
          sql.exec("delete from record_links where link = ?", change.to.name);
        }
        break;
      default:
        break;
    }
  }
}

function fitsType(field: FieldSpec, value: unknown): boolean {
  switch (field.type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "date":
      return typeof value === "string" && !Number.isNaN(Date.parse(value));
    case "json":
      return true;
  }
}

/** Refuses the plan if existing records break a tightened constraint. */
function validateData(
  sql: SqlStorage,
  proposed: SchemaSpec,
  changes: SchemaChange[],
) {
  const checked = new Set<string>();
  for (const change of changes) {
    if (
      change.type === "change-type" ||
      change.type === "require-field" ||
      change.type === "add-unique" ||
      (change.type === "add-field" && !change.field.optional)
    ) {
      checked.add(change.entity);
    }
  }
  const problems: string[] = [];
  for (const entityName of checked) {
    const entity = proposed.entities.find((item) => item.name === entityName);
    if (!entity) continue;
    const rows = recordsOf(sql, entityName);
    for (const field of entity.fields) {
      const missing = rows.filter(
        (row) =>
          row.data[field.name] === undefined || row.data[field.name] === null,
      );
      if (!field.optional && missing.length > 0) {
        problems.push(
          `${missing.length} ${entityName} record(s) have no ${field.name}, so it can't be required yet.`,
        );
      }
      const wrong = rows.filter(
        (row) =>
          row.data[field.name] !== undefined &&
          row.data[field.name] !== null &&
          !fitsType(field, row.data[field.name]),
      );
      if (wrong.length > 0) {
        problems.push(
          `${wrong.length} ${entityName} record(s) have a ${field.name} that isn't a ${field.type}.`,
        );
      }
      if (field.unique) {
        const seen = new Set<string>();
        let duplicates = 0;
        for (const row of rows) {
          const value = row.data[field.name];
          if (value === undefined || value === null) continue;
          const key = JSON.stringify(value);
          if (seen.has(key)) duplicates += 1;
          seen.add(key);
        }
        if (duplicates > 0) {
          problems.push(
            `${entityName}.${field.name} has ${duplicates} duplicate value(s), so it can't be unique yet.`,
          );
        }
      }
    }
  }
  for (const change of changes) {
    if (change.type !== "change-link" && change.type !== "add-link") continue;
    const link = change.type === "change-link" ? change.to : change.link;
    for (const [side, column] of [
      [link.forward, "source_id"],
      [link.reverse, "target_id"],
    ] as const) {
      if (side.has !== "one") continue;
      const { count } = sql
        .exec<{ count: number }>(
          `select count(*) as count from (
             select ${column} from record_links where link = ?
             group by ${column} having count(*) > 1
           )`,
          link.name,
        )
        .one();
      if (count > 0) {
        problems.push(
          `${count} ${side.entity} record(s) have several ${side.label}, so it can't become has-one yet.`,
        );
      }
    }
  }
  if (problems.length > 0) {
    throw new HttpError(
      409,
      "Existing records don't fit this schema.",
      problems,
    );
  }
}
