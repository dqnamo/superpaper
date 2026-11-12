import "server-only";
import { z } from "zod";

/** An optional variable; set-but-empty (as in .env.example) counts as unset. */
const optional = (schema: z.ZodString) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    schema.optional(),
  );

const serverEnvSchema = z.object({
  /** Pooled Postgres URL used by the app and Zero's mutate endpoint. */
  DATABASE_URL: z.string().min(1),
  /** zero-cache's public URL, sent to the browser. */
  NEXT_PUBLIC_ZERO_CACHE_URL: z.string().url(),
  /** Pepper for hashing OAuth tokens, API keys, sessions, and sign-in codes. */
  OAUTH_TOKEN_PEPPER: z.string().min(16),
  APP_ORIGIN: z.string().url(),
  /** The superpaper-email Cloudflare Worker that sends sign-in codes. */
  EMAIL_WORKER_URL: optional(z.string().url()),
  EMAIL_WORKER_SECRET: optional(z.string().min(16)),
  /** Cloudflare Email Sending REST API, if the Worker isn't used. */
  CLOUDFLARE_ACCOUNT_ID: optional(z.string().min(1)),
  CLOUDFLARE_EMAIL_API_TOKEN: optional(z.string().min(1)),
  /** Resend, used when Cloudflare isn't configured. */
  RESEND_API_KEY: optional(z.string().min(1)),
  EMAIL_FROM: optional(z.string().min(3)),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const result = serverEnvSchema.safeParse(process.env);
  if (!result.success) {
    const missing = result.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(`Superpaper is not configured. Check: ${missing}`);
  }
  return result.data;
}

export function isConfigured(): boolean {
  return serverEnvSchema.safeParse(process.env).success;
}
