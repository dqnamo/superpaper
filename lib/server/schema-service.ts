import "server-only";
import { id } from "@superlayer/admin";
import {
  schemaSpecToSuperlayer,
  superlayerSchemaToSpec,
} from "@/lib/schema/compiler";
import { schemaFingerprint } from "@/lib/schema/fingerprint";
import { assertPlanCurrent } from "@/lib/schema/plan";
import {
  parseSchemaSpec,
  renameSpecSchema,
  type SchemaPlan,
  type SchemaSpec,
} from "@/lib/schema/spec";
import { controlDb, HttpError } from "./control";
import { platformApi } from "./platform";
import { resolveTenant } from "./tenant";

const PLAN_TTL_MS = 10 * 60 * 1000;

export async function getLiveSchema(userId: string): Promise<SchemaSpec> {
  const tenant = await resolveTenant(userId);
  const { schema } = await platformApi().getSchema(tenant.appId);
  return superlayerSchemaToSpec(schema);
}

export async function createSchemaPlan(
  userId: string,
  input: unknown,
  renameInput: unknown = [],
): Promise<SchemaPlan> {
  const proposedSchema = parseSchemaSpec(input);
  const renames = renameSpecSchema.parse(renameInput);
  const current = await getLiveSchema(userId);
  const tenant = await resolveTenant(userId);
  const renameCommands = renames.map(
    (rename) =>
      `${rename.from}:${rename.to}` as `${string}.${string}:${string}.${string}`,
  );
  const apiPlan = await platformApi().planSchemaPush(tenant.appId, {
    schema: schemaSpecToSuperlayer(proposedSchema),
    overwrite: true,
    renames: renameCommands,
  });
  const steps = apiPlan.steps.map((step) => step.friendlyDescription);
  const destructiveTypes = new Set([
    "delete-attr",
    "remove-index",
    "remove-unique",
    "remove-required",
    "remove-data-type",
    "check-data-type",
  ]);
  const plan: SchemaPlan = {
    id: id(),
    baseFingerprint: schemaFingerprint(current),
    proposedSchema,
    steps,
    destructive: apiPlan.steps.some((step) => destructiveTypes.has(step.type)),
    renames,
    expiresAt: Date.now() + PLAN_TTL_MS,
  };

  const now = new Date();
  await controlDb().transact(
    controlDb().tx.schemaPlans[id()].update({
      planId: plan.id,
      userId,
      baseFingerprint: plan.baseFingerprint,
      proposedSchema,
      renames,
      steps,
      destructive: plan.destructive,
      expiresAt: new Date(plan.expiresAt),
      createdAt: now,
    }),
  );
  return plan;
}

export async function applySchemaPlan(
  userId: string,
  planId: string,
): Promise<SchemaSpec> {
  const db = controlDb();
  const result = await db.query({
    schemaPlans: { $: { where: { planId }, limit: 1 } },
  });
  const stored = result.schemaPlans[0];
  if (!stored || stored.userId !== userId)
    throw new HttpError(404, "Schema plan not found.");
  if (stored.appliedAt)
    throw new HttpError(409, "This schema plan has already been applied.");
  const current = await getLiveSchema(userId);
  try {
    assertPlanCurrent(
      {
        expiresAt: new Date(stored.expiresAt).getTime(),
        baseFingerprint: stored.baseFingerprint,
      },
      schemaFingerprint(current),
    );
  } catch (error) {
    throw new HttpError(
      409,
      error instanceof Error ? error.message : "Schema plan is stale.",
    );
  }
  const proposedSchema = parseSchemaSpec(stored.proposedSchema);
  const renames = renameSpecSchema.parse(stored.renames);
  const tenant = await resolveTenant(userId);
  const renameCommands = renames.map(
    (rename) =>
      `${rename.from}:${rename.to}` as `${string}.${string}:${string}.${string}`,
  );
  const pushed = await platformApi().schemaPush(tenant.appId, {
    schema: schemaSpecToSuperlayer(proposedSchema),
    overwrite: true,
    renames: renameCommands,
  });
  if (pushed.summary.errorCount > 0) {
    throw new HttpError(
      409,
      "Superlayer could not apply every schema step.",
      pushed.summary.erroredSteps,
    );
  }
  await db.transact(
    db.tx.schemaPlans[stored.id].update({ appliedAt: new Date() }),
  );
  return getLiveSchema(userId);
}
