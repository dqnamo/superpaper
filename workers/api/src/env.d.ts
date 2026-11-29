declare namespace Cloudflare {
  interface Env {
    WORKSPACE: DurableObjectNamespace<
      import("./workspace/workspace").Workspace
    >;
    DB: D1Database;
    /** The web app's origin; OAuth tokens are bound to `${APP_ORIGIN}/mcp`. */
    APP_ORIGIN: string;
    /** Pepper for every stored hash. Same value as the Postgres deployment. */
    OAUTH_TOKEN_PEPPER: string;
    /** Guards /admin/import/*, used by the data migration. */
    ADMIN_SECRET?: string;
    /** The superpaper-email Worker that sends sign-in codes. */
    EMAIL_WORKER_URL?: string;
    EMAIL_WORKER_SECRET?: string;
    /** "1" in local development: log sign-in codes instead of emailing them. */
    EMAIL_DEV_LOG?: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "Workspace";
  }
}
interface Env extends Cloudflare.Env {}
