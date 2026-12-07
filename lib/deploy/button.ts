/** Superpaper's source code. */
export const REPO_URL = "https://github.com/dqnamo/superpaper";

/**
 * The Deploy to Cloudflare flow: it copies the repository into the
 * visitor's GitHub and deploys their own Superpaper to their Cloudflare
 * account (README, "Deploy your own").
 */
export const DEPLOY_URL = `https://deploy.workers.cloudflare.com/?url=${REPO_URL}`;
