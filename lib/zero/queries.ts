import { defineQueries, defineQuery } from "@rocicorp/zero";
import { zql } from "./schema";

/**
 * Everything the browser may sync. The server resolves these by name with
 * the session's user id as `ctx`, so a client can never widen them to
 * another person's rows.
 *
 * A workspace is one person's knowledge base, so the browser syncs all of
 * it and runs SuperQL locally (lib/data/engine.ts).
 */
export const queries = defineQueries({
  workspace: {
    schema: defineQuery(({ ctx }) =>
      zql.userSchemas.where("userId", ctx.userId).one(),
    ),
    records: defineQuery(({ ctx }) => zql.records.where("userId", ctx.userId)),
    links: defineQuery(({ ctx }) =>
      zql.recordLinks.where("userId", ctx.userId),
    ),
    views: defineQuery(({ ctx }) => zql.views.where("userId", ctx.userId)),
  },
});
