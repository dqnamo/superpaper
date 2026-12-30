import { SignInIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
import { LandingPreview } from "./landing-preview";
import { Logo } from "./logo";
import { pill } from "./ui/pill";

/** A white pill link that opens in a new tab. */
function PillLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(pill.light, "h-9 px-4")}
    >
      {children}
    </a>
  );
}

/**
 * The homepage for signed-out visitors: a sidebar (a top bar on a phone)
 * beside the pitch and a glimpse of a workspace. Signing in is at /sign-in.
 */
export function LandingPage() {
  return (
    <div className="min-h-dvh bg-white md:flex">
      <aside className="flex items-center justify-between border-b border-grayscale-4 px-6 py-4 md:sticky md:top-0 md:h-dvh md:w-64 md:shrink-0 md:flex-col md:items-stretch md:border-r md:border-b-0 md:p-5">
        <Logo className="text-sm" markClassName="h-6" />
        <Link
          to="/sign-in"
          className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-grayscale-10 outline-none hover:bg-grayscale-3 hover:text-grayscale-12 focus-visible:ring-2 focus-visible:ring-accent-8 md:-mx-2.5"
        >
          <SignInIcon size={16} />
          Sign in
        </Link>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden md:sticky md:top-0 md:h-dvh">
        {/* Centred in the space above the preview. */}
        <div className="flex flex-1 flex-col items-start justify-center gap-5 px-6 py-12 md:px-12 md:py-0 lg:px-24">
          <div className="flex max-w-md flex-col gap-2">
            <h1 className="text-xl font-medium leading-snug tracking-[-0.01em] text-balance">
              A portable and flexible database that you can connect to all your
              agents.
            </h1>
            <p className="text-sm leading-6 text-grayscale-11 text-pretty">
              Shape it like your work, use it from any browser, even offline,
              and let every agent read and write it over MCP.
            </p>
          </div>
          {/* A copy on the visitor's own account, and the source. */}
          <div className="flex flex-wrap items-center gap-2">
            <PillLink href={DEPLOY_URL}>
              <CloudflareLogo className="size-5" />
              Deploy to Cloudflare
            </PillLink>
            <PillLink href={REPO_URL}>
              <GitHubLogo className="size-4" />
              GitHub
            </PillLink>
          </div>
        </div>
        <LandingPreview className="ml-6 h-[52%] shrink-0 max-md:h-[480px] md:ml-12 lg:ml-24" />
      </main>
    </div>
  );
}
