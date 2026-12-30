import {
  CurrencyDollarIcon,
  HouseIcon,
  type Icon,
  LightbulbIcon,
  SignInIcon,
  SquaresFourIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
import { Logo } from "./logo";
import { pill } from "./ui/pill";

const NAV: { to: string; label: string; icon: Icon }[] = [
  { to: "/", label: "Home", icon: HouseIcon },
  { to: "/how-it-works", label: "How it works", icon: LightbulbIcon },
  { to: "/use-cases", label: "Use cases", icon: SquaresFourIcon },
  { to: "/pricing", label: "Pricing", icon: CurrencyDollarIcon },
];

const navItem =
  "flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent-8";
const navIdle =
  "text-grayscale-10 hover:bg-grayscale-3 hover:text-grayscale-12";

/**
 * The public pages' chrome: a sidebar with the pages and a sign-in link. On
 * a phone it is a top bar, with the pages in a second row.
 */
export function LandingShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-white md:flex">
      <aside className="flex flex-wrap items-center justify-between gap-y-3 border-b border-grayscale-4 px-6 py-4 md:sticky md:top-0 md:h-dvh md:w-64 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:justify-start md:gap-y-6 md:border-r md:border-b-0 md:p-5">
        <Logo className="text-sm" markClassName="h-6" />
        <nav
          aria-label="Main"
          className="order-last -mx-2.5 flex w-[calc(100%+1.25rem)] gap-0.5 overflow-x-auto md:order-none md:flex-1 md:flex-col md:overflow-y-auto"
        >
          {NAV.map(({ to, label, icon: ItemIcon }) => (
            <NavLink
              key={to}
              to={to}
              end
              className={({ isActive }) =>
                cn(
                  navItem,
                  isActive
                    ? "bg-grayscale-3 font-medium text-grayscale-12"
                    : navIdle,
                )
              }
            >
              <ItemIcon size={16} className="max-md:hidden" />
              {label}
            </NavLink>
          ))}
        </nav>
        <Link to="/sign-in" className={cn(navItem, navIdle, "-mx-2.5")}>
          <SignInIcon size={16} />
          Sign in
        </Link>
      </aside>
      {children}
    </div>
  );
}

/** A public page of text: a title, an introduction, then its content. */
export function LandingArticle({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <LandingShell>
      <main className="min-w-0 flex-1 px-6 py-12 md:px-12 md:py-24 lg:px-24">
        <div className="max-w-2xl">
          <h1 className="text-xl font-medium leading-snug tracking-[-0.01em] text-balance">
            {title}
          </h1>
          <p className="mt-2 max-w-md text-sm leading-6 text-grayscale-11 text-pretty">
            {intro}
          </p>
          <div className="mt-10">{children}</div>
        </div>
      </main>
    </LandingShell>
  );
}

/** A white pill link that opens in a new tab. */
export function PillLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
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

/** A copy on the visitor's own Cloudflare account, and the source. */
export function ProjectLinks() {
  return (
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
  );
}
