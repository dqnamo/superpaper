import {
  apiSchemaToInstantSchemaDef,
  type InstantAPIPlatformSchema,
  i,
} from "@instantdb/platform";
import type { SchemaSpec } from "./spec";
import { normalizeSchemaSpec, parseSchemaSpec } from "./spec";

type AttributeBuilder = any;

function fieldBuilder(
  type: SchemaSpec["entities"][number]["fields"][number]["type"],
): AttributeBuilder {
  switch (type) {
    case "string":
      return i.string();
    case "number":
      return i.number();
    case "boolean":
      return i.boolean();
    case "date":
      return i.date();
    case "json":
      return i.any();
  }
}

export function schemaSpecToInstant(schemaInput: SchemaSpec) {
  const schema = parseSchemaSpec(schemaInput);
  const entities: Record<string, ReturnType<typeof i.entity>> = {};

  for (const entity of schema.entities) {
    const fields: Record<string, AttributeBuilder> = {};
    for (const field of entity.fields) {
      let builder = fieldBuilder(field.type);
      if (field.unique) builder = builder.unique();
      if (field.indexed) builder = builder.indexed();
      if (field.optional) builder = builder.optional();
      fields[field.name] = builder;
    }
    entities[entity.name] = i.entity(fields);
  }

  const links = Object.fromEntries(
    schema.links.map((link) => [
      link.name,
      {
        forward: {
          on: link.forward.entity,
          label: link.forward.label,
          has: link.forward.has,
          required: link.forward.required,
          onDelete: link.forward.onDelete,
        },
        reverse: {
          on: link.reverse.entity,
          label: link.reverse.label,
          has: link.reverse.has,
          required: link.reverse.required,
          onDelete: link.reverse.onDelete,
        },
      },
    ]),
  );

  return i.schema({ entities, links });
}

function apiType(
  attr: Record<string, unknown>,
): SchemaSpec["entities"][number]["fields"][number]["type"] {
  const inferred = attr["inferred-types"];
  if (Array.isArray(inferred)) {
    const value = inferred.find((candidate) => candidate !== "null");
    if (
      value === "string" ||
      value === "number" ||
      value === "boolean" ||
      value === "date"
    ) {
      return value;
    }
    if (value === "object" || value === "array") return "json";
  }
  const checked = attr["checked-data-type"];
  if (
    checked === "string" ||
    checked === "number" ||
    checked === "boolean" ||
    checked === "date"
  ) {
    return checked;
  }
  return "json";
}

export function instantApiSchemaToSpec(
  apiSchema: InstantAPIPlatformSchema,
): SchemaSpec {
  const entities = Object.entries(apiSchema.blobs)
    .filter(([name]) => !name.startsWith("$"))
    .map(([name, attributes]) => ({
      name,
      fields: Object.entries(attributes)
        .filter(([field]) => field !== "id")
        .map(([field, raw]) => {
          const attr = raw as unknown as Record<string, unknown>;
          return {
            name: field,
            type: apiType(attr),
            optional: attr["required?"] !== true,
            indexed: attr["index?"] === true,
            unique: attr["unique?"] === true,
          };
        }),
    }));

  const links = Object.values(apiSchema.refs).flatMap((raw, index) => {
    const attr = raw as unknown as Record<string, unknown>;
    const forward = attr["forward-identity"] as [string, string, string];
    const reverse = attr["reverse-identity"] as [string, string, string];
    if (forward[1].startsWith("$") || reverse[1].startsWith("$")) return [];
    const cardinality: "one" | "many" =
      attr.cardinality === "one" ? "one" : "many";
    const reverseCardinality: "one" | "many" =
      cardinality === "many" && attr["unique?"] === true ? "one" : "many";
    return [
      {
        name: `${forward[1]}${forward[2][0]?.toUpperCase()}${forward[2].slice(1)}${index || ""}`,
        forward: {
          entity: forward[1],
          label: forward[2],
          has: cardinality,
          required: attr["required?"] === true || undefined,
          onDelete:
            attr["on-delete"] === "cascade" ? ("cascade" as const) : undefined,
        },
        reverse: {
          entity: reverse[1],
          label: reverse[2],
          has: reverseCardinality,
          onDelete:
            attr["on-delete-reverse"] === "cascade"
              ? ("cascade" as const)
              : undefined,
        },
      },
    ];
  });

  return normalizeSchemaSpec({ entities, links });
}

type RuntimeAttr = {
  valueType?: string;
  required?: boolean;
  isIndexed?: boolean;
  config?: { indexed?: boolean; unique?: boolean };
  metadata?: { derivedType?: { type?: string } };
};

type RuntimeSchema = {
  entities: Record<string, { attrs: Record<string, RuntimeAttr> }>;
  links: Record<
    string,
    {
      forward: {
        on: string;
        label: string;
        has: "one" | "many";
        required?: boolean;
        onDelete?: "cascade";
      };
      reverse: {
        on: string;
        label: string;
        has: "one" | "many";
        required?: boolean;
        onDelete?: "cascade";
      };
    }
  >;
};

export function instantSchemaToSpec(input: unknown): SchemaSpec {
  const schema = input as RuntimeSchema;
  const entities = Object.entries(schema.entities)
    .filter(([name]) => !name.startsWith("$"))
    .map(([name, entity]) => ({
      name,
      fields: Object.entries(entity.attrs).map(([fieldName, attr]) => {
        const candidate =
          attr.metadata?.derivedType?.type ?? attr.valueType ?? "json";
        const type: SchemaSpec["entities"][number]["fields"][number]["type"] =
          candidate === "string" ||
          candidate === "number" ||
          candidate === "boolean" ||
          candidate === "date"
            ? candidate
            : "json";
        return {
          name: fieldName,
          type,
          optional: attr.required === false,
          indexed: attr.config?.indexed === true || attr.isIndexed === true,
          unique: attr.config?.unique === true,
        };
      }),
    }));
  const links = Object.entries(schema.links)
    .filter(
      ([name, link]) =>
        !name.startsWith("$") &&
        !link.forward.on.startsWith("$") &&
        !link.reverse.on.startsWith("$"),
    )
    .map(([name, link]) => ({
      name,
      forward: {
        entity: link.forward.on,
        label: link.forward.label,
        has: link.forward.has,
        required: link.forward.required,
        onDelete: link.forward.onDelete,
      },
      reverse: {
        entity: link.reverse.on,
        label: link.reverse.label,
        has: link.reverse.has,
        required: link.reverse.required,
        onDelete: link.reverse.onDelete,
      },
    }));
  return normalizeSchemaSpec({ entities, links });
}

export function platformSchemaToInstant(apiSchema: InstantAPIPlatformSchema) {
  return apiSchemaToInstantSchemaDef(apiSchema);
}
