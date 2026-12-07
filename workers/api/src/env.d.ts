declare namespace Cloudflare {
  interface Env {
    WORKSPACE: DurableObjectNamespace<
      import("./workspace/workspace").Workspace
    >;
    DB: D1Database;
    /** Nightly workspace and account backups (src/backups.ts). */
    BACKUPS?: R2Bucket;
    /**
     * The web app's origin; OAuth tokens are bound to `${APP_ORIGIN}/mcp`.
     * Optional in the dashboard: the fetch handler fills in the request's
     * origin when it is unset.
     */
    APP_ORIGIN: string;
    /** Pepper for every stored hash. Same value as the Postgres deployment. */
    OAUTH_TOKEN_PEPPER: string;
    /** Guards /admin/import/*, used by the data migration. */
    ADMIN_SECRET?: string;
    /** Email Sending binding for sign-in codes, and the sender. */
    EMAIL?: {
      send(message: {
        from: { email: string; name?: string };
        to: string;
        subject: string;
        text: string;
      }): Promise<unknown>;
    };
    EMAIL_FROM_ADDRESS?: string;
    EMAIL_FROM_NAME?: string;
    /** Or: the superpaper-email Worker. */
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
