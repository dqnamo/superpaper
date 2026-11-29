declare namespace Cloudflare {
  interface Env {
    WORKSPACE: DurableObjectNamespace<import("./workspace").Workspace>;
    DB: D1Database;
    /** Same value as the Next.js app's, so existing pp_ keys verify. */
    OAUTH_TOKEN_PEPPER: string;
    /** Guards POST /admin/import. */
    ADMIN_SECRET: string;
  }
  interface GlobalProps {
    mainModule: typeof import("./index");
    durableNamespaces: "Workspace";
  }
}
interface Env extends Cloudflare.Env {}
