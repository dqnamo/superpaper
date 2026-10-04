import type { SuperlayerRules } from "@superlayer/react";

const deny = { allow: { $default: "false" } } as const;

const rules = {
  $default: deny,
  $users: {
    allow: {
      view: "auth.id != null && auth.id == data.id",
      create: "true",
      update: "false",
      delete: "false",
    },
    fields: {
      email: "auth.id != null && auth.id == data.id",
    },
  },
  dataApps: deny,
  dataAppClaims: deny,
  schemaPlans: deny,
  apiKeys: deny,
  oauthClients: deny,
  oauthCodes: deny,
  oauthCodeUses: deny,
  oauthGrants: deny,
  oauthAccessTokens: deny,
  oauthRefreshTokens: deny,
  oauthRefreshUses: deny,
  attrs: deny,
} satisfies SuperlayerRules;

export default rules;
