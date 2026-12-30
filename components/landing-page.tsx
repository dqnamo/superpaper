import { CheckIcon } from "@phosphor-icons/react";
import { BotIcon, DatabaseIcon, ServerIcon } from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
import { CardPattern } from "./card-pattern";
import { USE_CASES } from "./landing-samples";
import { LandingShell } from "./landing-shell";
import { pill } from "./ui/pill";

/** A pill link that opens in a new tab. */
function PillLink({ href, children }: { href: string; children: ReactNode }) {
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

/** Deploys a copy to the visitor's own Cloudflare account. */
function DeployLink() {
  return (
    <PillLink href={DEPLOY_URL}>
      <CloudflareLogo className="size-5" />
      Deploy to Cloudflare
    </PillLink>
  );
}

function Hero() {
  return (
    <section
      id="home"
      className="scroll-mt-28 px-6 py-12 md:scroll-mt-0 md:px-12 md:py-24 lg:px-24"
    >
      <div className="flex flex-col items-start gap-5">
        <div className="flex max-w-md flex-col gap-2">
          <h1 className="text-xl font-medium leading-snug tracking-[-0.01em] text-balance">
            A portable and flexible database that you can connect to all your
            agents.
          </h1>
          <p className="text-sm leading-6 text-grayscale-11 text-pretty">
            Shape it like your work, use it from any browser, even offline, and
            let every agent read and write it over MCP.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DeployLink />
          <PillLink href={REPO_URL}>
            <GitHubLogo className="size-4" />
            GitHub
          </PillLink>
        </div>
      </div>
    </section>
  );
}

const FEATURES = [
  {
    icon: DatabaseIcon,
    title: "It's a database",
    body: "Make your own tables and fields, and link records to each other. Change them when your work changes.",
  },
  {
    icon: ServerIcon,
    title: "It's an MCP server",
    body: "Your database has its own MCP address, so any app that supports MCP can use it.",
  },
  {
    icon: BotIcon,
    title: "It connects to your agents",
    body: "Approve an agent, and it can read and write the same data you see. Undo anything it gets wrong.",
  },
];

/** What Superpaper is, in three columns under the hero. */
function Features() {
  return (
    <section
      aria-label="Features"
      className="px-6 pb-12 md:px-12 md:pb-24 lg:px-24"
    >
      <ul className="grid max-w-5xl gap-8 lg:grid-cols-3">
        {FEATURES.map((feature) => (
          <li key={feature.title}>
            <PikaIcon icon={feature.icon} size={20} />
            <h2 className="mt-3 text-sm font-medium leading-6">
              {feature.title}
            </h2>
            <p className="mt-1 max-w-md text-sm leading-6 text-grayscale-11 text-pretty">
              {feature.body}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A card for each use case. */
function UseCases() {
  return (
    <section
      id="use-cases"
      aria-labelledby="use-cases-title"
      className="scroll-mt-32 px-6 pb-12 md:scroll-mt-24 md:px-12 md:pb-24 lg:px-24"
    >
      <h2 id="use-cases-title" className="sr-only">
        Use cases
      </h2>
      <ul className="grid max-w-5xl grid-cols-2 gap-3 lg:grid-cols-4">
        {USE_CASES.map((item, index) => (
          // The card moves inside its slot, so its edge can't slip out from
          // under the pointer and flicker.
          <li key={item.label} className="group relative hover:z-10">
            <div
              className={cn(
                "relative flex aspect-[3/4] items-end overflow-hidden rounded-2xl p-4 text-sm font-medium text-white transition-[scale,rotate,box-shadow] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:shadow-xl motion-safe:group-hover:scale-[1.04] lg:max-xl:p-3",
                index % 2
                  ? "motion-safe:group-hover:rotate-[1.5deg]"
                  : "motion-safe:group-hover:-rotate-[1.5deg]",
                item.color,
              )}
            >
              <CardPattern pattern={item.pattern} />
              <span className="relative">{item.label}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A titled section: a title, an introduction, then its content. */
function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-28 border-t border-grayscale-4 px-6 py-16 md:scroll-mt-0 md:px-12 md:py-24 lg:px-24"
    >
      <div className="max-w-2xl">
        <h2
          id={`${id}-title`}
          className="text-xl font-medium leading-snug tracking-[-0.01em] text-balance"
        >
          {title}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-6 text-grayscale-11 text-pretty">
          {intro}
        </p>
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

function Plan({
  name,
  note,
  included,
  action,
}: {
  name: string;
  note: string;
  included: string[];
  action: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start rounded-2xl border border-grayscale-5 p-6">
      <h3 className="text-sm font-medium">{name}</h3>
      <p className="mt-2 flex items-baseline gap-2">
        <span className="text-2xl font-medium tracking-[-0.02em]">$0</span>
        <span className="text-sm text-grayscale-10">{note}</span>
      </p>
      <ul className="mt-5 mb-6 flex flex-1 flex-col gap-2.5 text-sm text-grayscale-11">
        {included.map((item) => (
          <li key={item} className="flex gap-2.5">
            <CheckIcon
              size={16}
              className="mt-0.5 shrink-0 text-accent-9"
              aria-hidden="true"
            />
            {item}
          </li>
        ))}
      </ul>
      {action}
    </div>
  );
}

function Pricing() {
  return (
    <Section
      id="pricing"
      title="Pricing"
      intro="Superpaper is free during the beta. It is also open source, so you can run your own copy."
    >
      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
        <Plan
          name="Hosted"
          note="during the beta"
          included={[
            "Every feature",
            "Nothing to set up: sign in with your email",
            "Nightly backups",
          ]}
          action={
            <Link to="/sign-in" className={cn(pill.light, "h-9 px-4")}>
              Start for free
            </Link>
          }
        />
        <Plan
          name="Run your own"
          note="open source"
          included={[
            "Every feature, with the full source code",
            "Your data stays in your own Cloudflare account",
            "Runs on Cloudflare's Workers Free plan",
          ]}
          action={<DeployLink />}
        />
      </div>
      <p className="mt-4 max-w-md text-xs leading-5 text-grayscale-10 text-pretty">
        If your own copy outgrows the free plan, you pay Cloudflare directly for
        its paid plan.
      </p>
    </Section>
  );
}

/** The homepage for signed-out visitors, all on one page. */
export function LandingPage() {
  return (
    <LandingShell>
      <Hero />
      <Features />
      <UseCases />
      <Pricing />
    </LandingShell>
  );
}
