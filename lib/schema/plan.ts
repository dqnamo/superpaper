import type { SchemaPlan } from "./spec";

export function assertPlanCurrent(
  plan: Pick<SchemaPlan, "expiresAt" | "baseFingerprint">,
  currentFingerprint: string,
  now = Date.now(),
) {
  if (plan.expiresAt <= now)
    throw new Error("This schema plan has expired. Create a new preview.");
  if (plan.baseFingerprint !== currentFingerprint) {
    throw new Error(
      "The schema changed after this plan was created. Create a new preview.",
    );
  }
}
