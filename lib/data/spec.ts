import { z } from "zod";

const entityName = z.string().min(1).max(64);
const recordReference = z
  .string()
  .min(1)
  .describe("A record UUID or an @ref declared by a create operation.");
const data = z.record(z.string(), z.unknown());

export const dataQueryInputSchema = z.object({
  query: z
    .record(z.string(), z.unknown())
    .describe(
      "An SuperQL object such as {tasks: {$: {where: {status: 'todo'}, order: {dueAt: 'asc'}, fields: ['title'], limit: 20}, tags: {}}}. Use schema relationship labels for nesting. Where supports equality, and/or, $ne, $isNull, $gt, $gte, $lt, $lte, $in, $like, and $ilike. Pagination is top-level only; limits default to 50 and are capped at 100.",
    ),
});

export const transactionOperationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    entity: entityName,
    id: z.string().uuid().optional(),
    ref: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
      .optional()
      .describe(
        "An optional local name that later operations can use as @name.",
      ),
    data,
  }),
  z.object({
    action: z.literal("update"),
    entity: entityName,
    id: recordReference,
    data,
  }),
  z.object({
    action: z.literal("merge"),
    entity: entityName,
    id: recordReference,
    data,
  }),
  z.object({
    action: z.literal("delete"),
    entity: entityName,
    id: recordReference,
  }),
  z.object({
    action: z.enum(["link", "unlink"]),
    entity: entityName,
    id: recordReference,
    label: z.string().min(1).max(64),
    targetIds: z.union([
      recordReference,
      z.array(recordReference).min(1).max(100),
    ]),
  }),
]);

export const dataTransactInputSchema = z.object({
  operations: z.array(transactionOperationSchema).min(1).max(100),
  confirm: z
    .literal(true)
    .optional()
    .describe("Required when a non-dry-run transaction contains a delete."),
  dryRun: z
    .boolean()
    .optional()
    .describe("Validate and resolve IDs without committing any changes."),
});

/**
 * What the browser's `transact` mutator accepts: the public operations plus
 * `upsert`, which creates the record or merges into it. Not offered over MCP.
 */
export const mutationOperationSchema = z.union([
  transactionOperationSchema,
  z.object({
    action: z.literal("upsert"),
    entity: entityName,
    id: z.string().uuid(),
    data,
  }),
]);

export const mutationInputSchema = z.object({
  operations: z.array(mutationOperationSchema).min(1).max(500),
});

export type TransactionOperation = z.infer<typeof mutationOperationSchema>;
export type DataTransactInput = z.infer<typeof dataTransactInputSchema>;
