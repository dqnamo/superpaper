import { CheckIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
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
      className="flex scroll-mt-28 flex-col gap-12 px-6 py-12 md:scroll-mt-0 md:gap-24 md:px-12 md:py-24 lg:px-24"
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
      <ul className="grid max-w-5xl grid-cols-2 gap-3 lg:grid-cols-4">
        {USE_CASES.map((item) => (
          <li
            key={item.label}
            className={cn(
              "flex aspect-[3/4] flex-col justify-end gap-2 rounded-2xl p-4 text-sm font-medium text-white",
              item.color,
            )}
          >
            <span aria-hidden="true" className="text-2xl leading-none">
              {item.emoji}
            </span>
            {item.label}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A section below the hero: a title, an introduction, then its content. */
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

const STEPS = [
  {
    title: "Shape it",
    body: "Start with notes, tasks and tags. Then add your own tables and fields in the schema builder, which shows what each change does before you apply it.",
  },
  {
    title: "Use it anywhere",
    body: "Your browser keeps a copy of your workspace, so it opens fast and works offline. Changes sync when you are back online.",
  },
  {
    title: "Connect your agents",
    body: "Add your MCP address to an agent, sign in and approve it. It can then read and write the same data you see.",
  },
  {
    title: "Undo mistakes",
    body: "Every change to your records is kept for 30 days, with who made it. If an agent gets something wrong, undo it.",
  },
];

function HowItWorks() {
  return (
    <Section
      id="how-it-works"
      title="How it works"
      intro="One database for your work, shared by you and your agents."
    >
      <ol className="border-t border-grayscale-4">
        {STEPS.map((step, index) => (
          <li
            key={step.title}
            className="flex gap-6 border-b border-grayscale-4 py-6"
          >
            <span className="font-mono text-xs leading-6 text-grayscale-9">
              {index + 1}
            </span>
            <div>
              <h3 className="text-sm font-medium leading-6">{step.title}</h3>
              <p className="mt-1 max-w-md text-sm leading-6 text-grayscale-11 text-pretty">
                {step.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function UseCases() {
  return (
    <Section
      id="use-cases"
      title="Use cases"
      intro="Your tables can be anything. Here are some ways to set them up."
    >
      <ul className="grid gap-x-8 border-t border-grayscale-4 sm:grid-cols-2">
        {USE_CASES.map((item) => (
          <li key={item.label} className="border-b border-grayscale-4 py-6">
            <h3 className="flex items-center gap-2 text-sm font-medium leading-6">
              <span aria-hidden="true">{item.emoji}</span>
              {item.label}
            </h3>
            <p className="mt-1 text-sm leading-6 text-grayscale-11 text-pretty">
              {item.about}
            </p>
            <ul className="mt-3 flex flex-wrap gap-1" aria-label="Tables">
              {item.tables.map((table) => (
                <li
                  key={table.name}
                  className="rounded-md border border-grayscale-4 bg-grayscale-2 px-1.5 py-px text-xs text-grayscale-11"
                >
                  {table.name}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Section>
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
      <HowItWorks />
      <UseCases />
      <Pricing />
    </LandingShell>
  );
}
