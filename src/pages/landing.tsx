/** One click: clone the repo into the visitor's GitHub and deploy it. */
const DEPLOY_URL =
  "https://deploy.workers.cloudflare.com/?url=https://github.com/dqnamo/superpaper";

/** Marketing landing page. Mostly blank for now. */
export default function LandingPage() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="flex flex-col items-center text-center">
        <div className="grid size-10 place-items-center rounded-xl bg-accent-9 font-mono text-sm font-bold text-white">
          S
        </div>
        <h1 className="mt-4 text-xl font-semibold tracking-tight">
          Superpaper
        </h1>
        <p className="mt-1 max-w-xs text-sm text-grayscale-10">
          Run your own copy on your Cloudflare account.
        </p>
        <a
          href={DEPLOY_URL}
          target="_blank"
          rel="noreferrer"
          className="mt-6 rounded-md outline-none transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] motion-reduce:transform-none"
        >
          <img
            src="https://deploy.workers.cloudflare.com/button"
            alt="Deploy to Cloudflare"
            width={184}
            height={39}
          />
        </a>
      </div>
    </main>
  );
}
