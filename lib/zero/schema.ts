import {
  createBuilder,
  createSchema,
  json,
  number,
  type ReadonlyJSONObject,
  relationships,
  string,
  table,
} from "@rocicorp/zero";
import type { SchemaSpec } from "@/lib/schema/spec";

/**
 * The tables Zero syncs to the browser. Everything else (sessions, OAuth,
 * API keys, schema plans) stays server-only and is not in the `zero_data`
 * publication.
 *
 * Timestamps arrive as epoch milliseconds.
 */

const userSchemas = table("userSchemas")
  .from("user_schemas")
  .columns({
    userId: string().from("user_id"),
    spec: json<SchemaSpec>(),
    fingerprint: string(),
    updatedAt: number().from("updated_at"),
  })
  .primaryKey("userId");

const records = table("records")
  .columns({
    id: string(),
    userId: string().from("user_id"),
    entity: string(),
    data: json<ReadonlyJSONObject>(),
    createdAt: number().from("created_at"),
    updatedAt: number().from("updated_at"),
  })
  .primaryKey("id");

const recordLinks = table("recordLinks")
  .from("record_links")
  .columns({
    id: string(),
    userId: string().from("user_id"),
    link: string(),
    sourceId: string().from("source_id"),
    targetId: string().from("target_id"),
    createdAt: number().from("created_at"),
  })
  .primaryKey("id");

const views = table("views")
  .columns({
    id: string(),
    userId: string().from("user_id"),
    slug: string(),
    name: string(),
    description: string().optional(),
    query: json<ReadonlyJSONObject>(),
    parameters: json<ReadonlyJSONObject>().optional(),
    createdAt: number().from("created_at"),
    updatedAt: number().from("updated_at"),
  })
  .primaryKey("id");

const recordRelationships = relationships(records, ({ many }) => ({
  outgoing: many({
    sourceField: ["id"],
    destSchema: recordLinks,
    destField: ["sourceId"],
  }),
  incoming: many({
    sourceField: ["id"],
    destSchema: recordLinks,
    destField: ["targetId"],
  }),
}));

export const schema = createSchema({
  tables: [userSchemas, records, recordLinks, views],
  relationships: [recordRelationships],
});

export type Schema = typeof schema;

export const zql = createBuilder(schema);

/** Who is asking. Supplied by the server from the session, never the client. */
export type ZeroContext = { userId: string };

declare module "@rocicorp/zero" {
  interface DefaultTypes {
    schema: Schema;
    context: ZeroContext;
  }
}
