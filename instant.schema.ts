import { i } from "@instantdb/react";

const schema = i.schema({
  entities: {
    dataApps: i.entity({
      userId: i.string().unique().indexed(),
      appId: i.string().unique().indexed().optional(),
      encryptedAdminToken: i.string().optional(),
      clientAccessVersion: i.number().optional(),
      systemSchemaVersion: i.number().optional(),
      status: i.string().indexed(),
      error: i.string().optional(),
      createdAt: i.date().indexed(),
      updatedAt: i.date().indexed(),
    }),
    schemaPlans: i.entity({
      planId: i.string().unique().indexed(),
      userId: i.string().indexed(),
      baseFingerprint: i.string(),
      proposedSchema: i.any(),
      renames: i.any(),
      steps: i.any(),
      destructive: i.boolean(),
      expiresAt: i.date().indexed(),
      appliedAt: i.date().optional(),
      createdAt: i.date().indexed(),
    }),
    oauthClients: i.entity({
      clientId: i.string().unique().indexed(),
      clientName: i.string().optional(),
      redirectUris: i.any(),
      createdAt: i.date().indexed(),
    }),
    oauthCodes: i.entity({
      codeHash: i.string().unique().indexed(),
      userId: i.string().indexed(),
      clientId: i.string().indexed(),
      redirectUri: i.string(),
      scopes: i.any(),
      codeChallenge: i.string(),
      resource: i.string(),
      expiresAt: i.date().indexed(),
      consumedAt: i.date().optional(),
      createdAt: i.date().indexed(),
    }),
    oauthCodeUses: i.entity({
      codeHash: i.string().unique().indexed(),
      createdAt: i.date().indexed(),
    }),
    oauthGrants: i.entity({
      userId: i.string().indexed(),
      clientId: i.string().indexed(),
      scopes: i.any(),
      resource: i.string(),
      createdAt: i.date().indexed(),
      revokedAt: i.date().optional(),
    }),
    oauthAccessTokens: i.entity({
      tokenHash: i.string().unique().indexed(),
      userId: i.string().indexed(),
      clientId: i.string().indexed(),
      scopes: i.any(),
      resource: i.string(),
      expiresAt: i.date().indexed(),
      revokedAt: i.date().optional(),
      createdAt: i.date().indexed(),
    }),
    oauthRefreshTokens: i.entity({
      tokenHash: i.string().unique().indexed(),
      familyId: i.string().indexed(),
      userId: i.string().indexed(),
      clientId: i.string().indexed(),
      scopes: i.any(),
      resource: i.string(),
      expiresAt: i.date().indexed(),
      rotatedAt: i.date().optional(),
      revokedAt: i.date().optional(),
      createdAt: i.date().indexed(),
    }),
    oauthRefreshUses: i.entity({
      tokenHash: i.string().unique().indexed(),
      createdAt: i.date().indexed(),
    }),
  },
  links: {},
});

export type AppSchema = typeof schema;
export default schema;
