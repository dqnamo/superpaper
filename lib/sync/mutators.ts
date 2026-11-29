import { z } from "zod";
import { normalizeDataQuery } from "@/lib/data/query";
import { mutationInputSchema } from "@/lib/data/spec";
import {
  applyOperations,
  prepareOperations,
  type RecordStore,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import type { SchemaSpec } from "@/lib/schema/spec";
import { resolveViewQuery } from "@/lib/views/query-template";
import { viewCreateSchema } from "@/lib/views/spec";
import type { MutationName, ViewRow } from "./protocol";

/** Saved views, as a mutator sees them. */
export interface ViewStore {
  get(id: string): Promise<ViewRow | undefined>;
  bySlug(slug: string): Promise<ViewRow | undefined>;
  /** Inserts or replaces the view with this id. */
  put(row: ViewRow): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Everything a mutator may read and write: one person's workspace. */
export type MutationTx = {
  schema: SchemaSpec;
  records: RecordStore;
  views: ViewStore;
  now: number;
};

function parse<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new HttpError(400, z.prettifyError(result.error));
  }
  return result.data;
}

const viewSaveSchema = viewCreateSchema.extend({
  id: z.string().uuid(),
  slug: viewCreateSchema.shape.slug.unwrap(),
});

export type SaveViewArgs = z.input<typeof viewSaveSchema>;
export type TransactArgs = z.input<typeof mutationInputSchema>;

/**
 * The browser's writes. Each runs twice: in the browser against its local
 * copy, for an instant result, and in the Workspace Durable Object, where
 * that run is the one that counts. Both runs see the same code, so they only
 * differ when the server knows something the browser didn't yet.
 */
export const mutators: Record<
  MutationName,
  (tx: MutationTx, args: unknown) => Promise<void>
> = {
  /** Record writes, in the same operation format MCP's `transact` uses. */
  async "data.transact"(tx, args) {
    const { operations } = parse(mutationInputSchema, args);
    const prepared = prepareOperations(tx.schema, operations);
    await applyOperations(tx.schema, tx.records, prepared.operations);
  },

  /** Creates or replaces a saved view. */
  async "views.save"(tx, raw) {
    const args = parse(viewSaveSchema, raw);
    // Throws if the query no longer fits the schema.
    const resolved = resolveViewQuery(tx.schema, args.query, args.parameters);
    normalizeDataQuery(tx.schema, resolved.query);
    const sameSlug = await tx.views.bySlug(args.slug);
    if (sameSlug && sameSlug.id !== args.id) {
      throw new HttpError(409, `A view named "${args.slug}" already exists.`);
    }
    const existing = await tx.views.get(args.id);
    await tx.views.put({
      id: args.id,
      slug: args.slug,
      name: args.name,
      description: args.description ?? null,
      query: args.query,
      parameters: args.parameters ?? null,
      createdAt: existing?.createdAt ?? tx.now,
      updatedAt: tx.now,
    });
  },

  async "views.delete"(tx, raw) {
    const args = parse(z.object({ id: z.string().uuid() }), raw);
    if (await tx.views.get(args.id)) await tx.views.delete(args.id);
  },
};

export function isMutationName(name: unknown): name is MutationName {
  return typeof name === "string" && Object.hasOwn(mutators, name);
}

export async function runMutation(
  tx: MutationTx,
  name: MutationName,
  args: unknown,
) {
  await mutators[name](tx, args);
}
