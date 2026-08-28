import "server-only";
import { z } from "zod";

const serverEnvSchema = z.object({
  INSTANT_API_URI: z.url().default("https://api.instantdb.com"),
  NEXT_PUBLIC_INSTANT_APP_ID: z.string().uuid(),
  INSTANT_APP_ADMIN_TOKEN: z.string().min(1),
  INSTANT_PLATFORM_TOKEN: z.string().min(1),
  DATA_APP_ENCRYPTION_KEY: z.string().min(1),
  OAUTH_TOKEN_PEPPER: z.string().min(16),
  APP_ORIGIN: z.string().url(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const result = serverEnvSchema.safeParse(process.env);
  if (!result.success) {
    const missing = result.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(`Projectpaper is not configured. Check: ${missing}`);
  }
  return result.data;
}

export function isConfigured(): boolean {
  return serverEnvSchema.safeParse(process.env).success;
}
