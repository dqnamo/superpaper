import { z } from "zod";

export const FIELD_TYPES = [
  "string",
  "number",
  "boolean",
  "date",
  "json",
] as const;

/**
 * Entity that stores saved views inside each tenant data app.
 *
 * User-authored identifiers must start with a letter, so this name can never
 * collide with an entity somebody creates through the schema builder or MCP.
 * It is injected when compiling a schema for Superlayer and stripped when reading
 * one back, so it never appears in a `SchemaSpec`.
 */
export const VIEWS_ENTITY = "_views";

export function isSystemEntity(name: string): boolean {
  return name.startsWith("$") || name === VIEWS_ENTITY;
}

export type FieldType = (typeof FIELD_TYPES)[number];
export type Cardinality = "one" | "many";

export type FieldSpec = {
  name: string;
  type: FieldType;
  optional: boolean;
  indexed: boolean;
  unique: boolean;
};

export type EntitySpec = {
  name: string;
  fields: FieldSpec[];
};

export type LinkSideSpec = {
  entity: string;
  label: string;
  has: Cardinality;
  required?: boolean;
  onDelete?: "cascade";
};

export type LinkSpec = {
  name: string;
  forward: LinkSideSpec;
  reverse: LinkSideSpec;
};

export type SchemaSpec = {
  entities: EntitySpec[];
  links: LinkSpec[];
};

export type RenameSpec = {
  from: string;
  to: string;
};

export type SchemaPlan = {
  id: string;
  baseFingerprint: string;
  proposedSchema: SchemaSpec;
  steps: string[];
  destructive: boolean;
  renames: RenameSpec[];
  expiresAt: number;
};

const identifier = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, "Use letters, numbers, and underscores.");

const fieldSchema = z
  .object({
    name: identifier,
    type: z.enum(FIELD_TYPES),
    optional: z.boolean(),
    indexed: z.boolean(),
    unique: z.boolean(),
  })
  .superRefine((field, context) => {
    if (field.unique && !field.indexed) {
      context.addIssue({
        code: "custom",
        message: "Unique fields must also be indexed.",
        path: ["indexed"],
      });
    }
  });

const linkSideSchema = z.object({
  entity: identifier,
  label: identifier,
  has: z.enum(["one", "many"]),
  required: z.boolean().optional(),
  onDelete: z.literal("cascade").optional(),
});

export const schemaSpecSchema = z
  .object({
    entities: z
      .array(z.object({ name: identifier, fields: z.array(fieldSchema) }))
      .min(1),
    links: z.array(
      z.object({
        name: identifier,
        forward: linkSideSchema,
        reverse: linkSideSchema,
      }),
    ),
  })
  .superRefine((schema, context) => {
    const entityNames = new Set<string>();
    for (const [entityIndex, entity] of schema.entities.entries()) {
      if (entityNames.has(entity.name)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate entity: ${entity.name}`,
          path: ["entities", entityIndex, "name"],
        });
      }
      entityNames.add(entity.name);
      const fields = new Set<string>();
      for (const [fieldIndex, field] of entity.fields.entries()) {
        if (fields.has(field.name) || field.name === "id") {
          context.addIssue({
            code: "custom",
            message: `Duplicate or reserved field: ${field.name}`,
            path: ["entities", entityIndex, "fields", fieldIndex, "name"],
          });
        }
        fields.add(field.name);
      }
    }

    const links = new Set<string>();
    for (const [linkIndex, link] of schema.links.entries()) {
      if (links.has(link.name)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate relation: ${link.name}`,
          path: ["links", linkIndex, "name"],
        });
      }
      links.add(link.name);
      for (const side of [link.forward, link.reverse]) {
        if (!entityNames.has(side.entity)) {
          context.addIssue({
            code: "custom",
            message: `Unknown entity: ${side.entity}`,
            path: ["links", linkIndex],
          });
        }
      }
    }
  });

export const renameSpecSchema = z.array(
  z.object({
    from: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*$/),
    to: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*$/),
  }),
);

export function parseSchemaSpec(input: unknown): SchemaSpec {
  return normalizeSchemaSpec(schemaSpecSchema.parse(input));
}

export function normalizeSchemaSpec(schema: SchemaSpec): SchemaSpec {
  return {
    entities: schema.entities
      .map((entity) => ({
        ...entity,
        fields: [...entity.fields].sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    links: [...schema.links].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function findEntity(schema: SchemaSpec, name: string): EntitySpec {
  const entity = schema.entities.find((candidate) => candidate.name === name);
  if (!entity) {
    throw new Error(`Unknown entity: ${name}`);
  }
  return entity;
}
