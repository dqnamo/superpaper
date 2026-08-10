import type { SchemaSpec } from "./spec";

export const STARTER_SCHEMA: SchemaSpec = {
  entities: [
    {
      name: "notes",
      fields: [
        {
          name: "title",
          type: "string",
          optional: false,
          indexed: false,
          unique: false,
        },
        {
          name: "body",
          type: "string",
          optional: true,
          indexed: false,
          unique: false,
        },
        {
          name: "createdAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
        {
          name: "updatedAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
      ],
    },
    {
      name: "tags",
      fields: [
        {
          name: "name",
          type: "string",
          optional: false,
          indexed: true,
          unique: true,
        },
        {
          name: "createdAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
      ],
    },
    {
      name: "tasks",
      fields: [
        {
          name: "title",
          type: "string",
          optional: false,
          indexed: false,
          unique: false,
        },
        {
          name: "details",
          type: "string",
          optional: true,
          indexed: false,
          unique: false,
        },
        {
          name: "status",
          type: "string",
          optional: false,
          indexed: true,
          unique: false,
        },
        {
          name: "dueAt",
          type: "date",
          optional: true,
          indexed: true,
          unique: false,
        },
        {
          name: "completedAt",
          type: "date",
          optional: true,
          indexed: true,
          unique: false,
        },
        {
          name: "createdAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
        {
          name: "updatedAt",
          type: "date",
          optional: false,
          indexed: true,
          unique: false,
        },
      ],
    },
  ],
  links: [
    {
      name: "notesTags",
      forward: { entity: "notes", label: "tags", has: "many" },
      reverse: { entity: "tags", label: "notes", has: "many" },
    },
    {
      name: "tasksTags",
      forward: { entity: "tasks", label: "tags", has: "many" },
      reverse: { entity: "tags", label: "tasks", has: "many" },
    },
    {
      name: "taskNote",
      forward: { entity: "tasks", label: "note", has: "one" },
      reverse: { entity: "notes", label: "tasks", has: "many" },
    },
  ],
};
