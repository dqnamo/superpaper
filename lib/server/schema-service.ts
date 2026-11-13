import "server-only";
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
  type RenameSpec,
  renameSpecSchema,
  type SchemaPlan,
  type SchemaSpec,
} from "@/lib/schema/spec";
import { sql, type Transaction, transaction } from "./db";
import { getLiveSchema, lockWorkspace } from "./workspace";

export { getLiveSchema };

const PLAN_TTL_MS = 10 * 60 * 1000;

function planChanges(
  current: SchemaSpec,
  proposed: SchemaSpec,
  renames: RenameSpec[],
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

export async function createSchemaPlan(
  userId: string,
  input: unknown,
  renameInput: unknown = [],
): Promise<SchemaPlan> {
  const proposedSchema = parseSchemaSpec(input);
  const renames = renameSpecSchema.parse(renameInput);
  const current = await getLiveSchema(userId);
  const changes = planChanges(current, proposedSchema, renames);
  const plan: SchemaPlan = {
    id: crypto.randomUUID(),
    baseFingerprint: schemaFingerprint(current),
    proposedSchema,
    steps: changes.map(describeChange),
    destructive: changes.some(isDestructive),
    renames,
    expiresAt: Date.now() + PLAN_TTL_MS,
  };
  await sql()`
    insert into schema_plans (id, user_id, base_fingerprint, proposed_schema,
      renames, steps, destructive, expires_at)
    values (${plan.id}, ${userId}, ${plan.baseFingerprint},
      ${sql().json(proposedSchema as never)}, ${sql().json(renames as never)},
      ${sql().json(plan.steps)}, ${plan.destructive},
      ${new Date(plan.expiresAt)})`;
  return plan;
}

type StoredPlan = {
  id: string;
  base_fingerprint: string;
  proposed_schema: unknown;
  renames: unknown;
  expires_at: Date;
  applied_at: Date | null;
};

export async function applySchemaPlan(
  userId: string,
  planId: string,
): Promise<SchemaSpec> {
  return transaction(async (tx) => {
    await lockWorkspace(tx, userId);
    const [stored] = await tx<StoredPlan[]>`
      select id, base_fingerprint, proposed_schema, renames, expires_at, applied_at
      from schema_plans where id = ${planId} and user_id = ${userId}
      for update`;
    if (!stored) throw new HttpError(404, "Schema plan not found.");
    if (stored.applied_at)
      throw new HttpError(409, "This schema plan has already been applied.");
    const [row] = await tx<{ spec: SchemaSpec }[]>`
      select spec from user_schemas where user_id = ${userId} for update`;
    if (!row) throw new HttpError(409, "Your workspace is not ready yet.");
    const current = row.spec;
    try {
      assertPlanCurrent(
        {
          expiresAt: stored.expires_at.getTime(),
          baseFingerprint: stored.base_fingerprint,
        },
        schemaFingerprint(current),
      );
    } catch (error) {
      throw new HttpError(
        409,
        error instanceof Error ? error.message : "Schema plan is stale.",
      );
    }
    const proposed = parseSchemaSpec(stored.proposed_schema);
    const renames = renameSpecSchema.parse(stored.renames);
    const changes = planChanges(current, proposed, renames);
    await migrateData(tx, userId, changes);
    await validateData(tx, userId, proposed, changes);
    await tx`
      update user_schemas
      set spec = ${tx.json(proposed as never)},
          fingerprint = ${schemaFingerprint(proposed)},
          updated_at = now()
      where user_id = ${userId}`;
    await tx`update schema_plans set applied_at = now() where id = ${planId}`;
    return proposed;
  });
}

/** Moves and drops stored values so they match the new schema. */
async function migrateData(
  tx: Transaction,
  userId: string,
  changes: SchemaChange[],
) {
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
    const rows = await tx<{ id: string; data: Record<string, unknown> }[]>`
      select id, data from records where user_id = ${userId} and entity = ${entity}`;
    for (const row of rows) {
      const next = { ...row.data };
      for (const { from } of renames) delete next[from];
      for (const { from, to } of renames) {
        if (row.data[from] !== undefined) next[to] = row.data[from];
      }
      await tx`update records set data = ${tx.json(next as never)}, updated_at = now()
               where id = ${row.id}`;
    }
  }
  for (const change of changes) {
    switch (change.type) {
      case "delete-entity":
        await tx`delete from records
                 where user_id = ${userId} and entity = ${change.entity}`;
        break;
      case "delete-field":
        await tx`update records set data = data - ${change.field}::text, updated_at = now()
                 where user_id = ${userId} and entity = ${change.entity}
                   and data ? ${change.field}`;
        break;
      case "delete-link":
        await tx`delete from record_links
                 where user_id = ${userId} and link = ${change.link.name}`;
        break;
      case "change-link":
        if (
          change.from.forward.entity !== change.to.forward.entity ||
          change.from.reverse.entity !== change.to.reverse.entity
        ) {
          await tx`delete from record_links
                   where user_id = ${userId} and link = ${change.to.name}`;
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
async function validateData(
  tx: Transaction,
  userId: string,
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
    const rows = await tx<{ id: string; data: Record<string, unknown> }[]>`
      select id, data from records
      where user_id = ${userId} and entity = ${entityName}`;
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
      const [{ count }] = await tx<{ count: number }[]>`
        select count(*)::int as count from (
          select ${tx(column)} from record_links
          where user_id = ${userId} and link = ${link.name}
          group by ${tx(column)} having count(*) > 1
        ) over_linked`;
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
