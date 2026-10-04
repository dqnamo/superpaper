import type { SuperlayerRules } from "@superlayer/react";

export const DATA_APP_PERMISSIONS = {
  $default: { allow: { $default: "auth.id != null" } },
  $users: {
    allow: {
      view: "auth.id != null && auth.id == data.id",
      create: "false",
      update: "false",
      delete: "false",
    },
    fields: {
      email: "auth.id != null && auth.id == data.id",
    },
  },
  attrs: { allow: { $default: "false" } },
} satisfies SuperlayerRules;

export const DATA_APP_PERMISSIONS_VERSION = 1;
