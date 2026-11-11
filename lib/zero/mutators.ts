import {
  defineMutator,
  defineMutators,
  type ReadonlyJSONObject,
  type ReadonlyJSONValue,
  type Transaction,
} from "@rocicorp/zero";
import { z } from "zod";
import { normalizeDataQuery } from "@/lib/data/query";
import { mutationInputSchema } from "@/lib/data/spec";
import {
  applyOperations,
  prepareOperations,
  type RecordStore,
  type StoreLink,
} from "@/lib/data/transaction";
import { HttpError } from "@/lib/errors";
import type { SchemaSpec } from "@/lib/schema/spec";
import { resolveViewQuery } from "@/lib/views/query-template";
import { viewCreateSchema } from "@/lib/views/spec";
import { type Schema, type ZeroContext, zql } from "./schema";

type Tx = Transaction<Schema>;

/**
 * On the server, serialize each person's writes so unique-field and
 * one-link checks can't race. A no-op in the browser.
 */
async function lockWorkspace(tx: Tx, userId: string) {
  if (tx.location === "server") {
    await tx.dbTransaction.query(
      "select pg_advisory_xact_lock(hashtextextended($1, 0))",
      [userId],
    );
  }
}

export async function readSchema(tx: Tx, userId: string): Promise<SchemaSpec> {
  const row = await tx.run(zql.userSchemas.where("userId", userId).one());
  if (!row) {
    throw new HttpError(409, "Your workspace is not ready yet.");
  }
  return row.spec as SchemaSpec;
}

/** RecordStore over a Zero transaction, scoped to `userId`. */
export function zeroRecordStore(tx: Tx, userId: string): RecordStore {
  const ownLink = async (id: string) => {
    const row = await tx.run(zql.recordLinks.where("id", id).one());
    return row && row.userId === userId ? row : undefined;
  };
  const toLink = (row: {
    id: string;
    link: string;
    sourceId: string;
    targetId: string;
  }): StoreLink => ({
    id: row.id,
    link: row.link,
    sourceId: row.sourceId,
    targetId: row.targetId,
  });
  return {
    async getRecord(id) {
      const row = await tx.run(zql.records.where("id", id).one());
      if (!row || row.userId !== userId) return;
      return {
        id: row.id,
        entity: row.entity,
        data: (row.data ?? {}) as Record<string, unknown>,
      };
    },
    async recordsOf(entity) {
      const rows = await tx.run(
        zql.records.where("userId", userId).where("entity", entity),
      );
      return rows.map((row) => ({
        id: row.id,
        entity: row.entity,
        data: (row.data ?? {}) as Record<string, unknown>,
      }));
    },
    async insertRecord(record) {
      // Zero's server insert is ON CONFLICT DO NOTHING, so an id already
      // used by someone else's record would silently drop this write.
      if (await tx.run(zql.records.where("id", record.id).one())) {
        throw new HttpError(409, `Record ${record.id} already exists.`);
      }
      const now = Date.now();
      await tx.mutate.records.insert({
        id: record.id,
        userId,
        entity: record.entity,
        data: record.data as ReadonlyJSONObject,
        createdAt: now,
        updatedAt: now,
      });
    },
    async updateRecord(id, data) {
      await tx.mutate.records.update({
        id,
        data: data as ReadonlyJSONObject,
        updatedAt: Date.now(),
      });
    },
    async deleteRecord(id) {
      await tx.mutate.records.delete({ id });
    },
    async linksFrom(link, sourceId) {
      const rows = await tx.run(
        zql.recordLinks
          .where("userId", userId)
          .where("link", link)
          .where("sourceId", sourceId),
      );
      return rows.map(toLink);
    },
    async linksTo(link, targetId) {
      const rows = await tx.run(
        zql.recordLinks
          .where("userId", userId)
          .where("link", link)
          .where("targetId", targetId),
      );
      return rows.map(toLink);
    },
    async insertLink(row) {
      await tx.mutate.recordLinks.insert({
        ...row,
        userId,
        createdAt: Date.now(),
      });
    },
    async deleteLink(id) {
      if (await ownLink(id)) await tx.mutate.recordLinks.delete({ id });
    },
  };
}

/** Validates and applies record operations for `ctx.userId`. */
export async function runTransact(
  tx: Tx,
  ctx: ZeroContext,
  operations: z.infer<typeof mutationInputSchema>["operations"],
) {
  await lockWorkspace(tx, ctx.userId);
  const schema = await readSchema(tx, ctx.userId);
  const prepared = prepareOperations(schema, operations);
  return applyOperations(
    schema,
    zeroRecordStore(tx, ctx.userId),
    prepared.operations,
  );
}

const viewInputSchema = viewCreateSchema.extend({
  id: z.string().uuid(),
  slug: viewCreateSchema.shape.slug.unwrap(),
});

/**
 * Zod output types contain `unknown`, which Zero's JSON-typed validator slot
 * rejects, so mutators take JSON and parse it themselves.
 */
function parse<T>(schema: z.ZodType<T>, args: ReadonlyJSONValue | undefined) {
  const result = schema.safeParse(args);
  if (!result.success) {
    throw new HttpError(400, z.prettifyError(result.error));
  }
  return result.data;
}

export type TransactArgs = { operations: ReadonlyJSONObject[] };
export type SaveViewArgs = ReadonlyJSONObject & {
  id: string;
  slug: string;
  name: string;
};

export const mutators = defineMutators({
  data: {
    /** Record writes, in the same operation format MCP's `transact` uses. */
    transact: defineMutator<TransactArgs>(async ({ tx, ctx, args }) => {
      await runTransact(tx, ctx, parse(mutationInputSchema, args).operations);
    }),
  },
  views: {
    /** Creates or replaces a saved view. */
    save: defineMutator<SaveViewArgs>(async ({ tx, ctx, args: raw }) => {
      const args = parse(viewInputSchema, raw);
      await lockWorkspace(tx, ctx.userId);
      const schema = await readSchema(tx, ctx.userId);
      // Throws if the query no longer fits the schema.
      const resolved = resolveViewQuery(schema, args.query, args.parameters);
      normalizeDataQuery(schema, resolved.query);
      const sameSlug = await tx.run(
        zql.views.where("userId", ctx.userId).where("slug", args.slug).one(),
      );
      if (sameSlug && sameSlug.id !== args.id) {
        throw new HttpError(409, `A view named "${args.slug}" already exists.`);
      }
      const existing = await tx.run(zql.views.where("id", args.id).one());
      if (existing && existing.userId !== ctx.userId) {
        throw new HttpError(404, "View not found.");
      }
      const now = Date.now();
      await tx.mutate.views.upsert({
        id: args.id,
        userId: ctx.userId,
        slug: args.slug,
        name: args.name,
        description: args.description ?? null,
        query: args.query as ReadonlyJSONObject,
        parameters: (args.parameters as ReadonlyJSONObject) ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
    }),
    delete: defineMutator<{ id: string }>(async ({ tx, ctx, args: raw }) => {
      const args = parse(z.object({ id: z.string().uuid() }), raw);
      const existing = await tx.run(zql.views.where("id", args.id).one());
      if (existing?.userId === ctx.userId) {
        await tx.mutate.views.delete({ id: args.id });
      }
    }),
  },
});
