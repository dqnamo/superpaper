import { CheckIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { CloudflareLogo } from "@/components/brand-icons";
import { LandingArticle, PillLink } from "@/components/landing-shell";
import { pill } from "@/components/ui/pill";
import { cn } from "@/helpers/classname-helper";
import { DEPLOY_URL } from "@/lib/deploy/button";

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
    <section className="flex flex-col items-start rounded-2xl border border-grayscale-5 p-6">
      <h2 className="text-sm font-medium">{name}</h2>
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
    </section>
  );
}

export default function PricingPage() {
  return (
    <LandingArticle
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
          action={
            <PillLink href={DEPLOY_URL}>
              <CloudflareLogo className="size-5" />
              Deploy to Cloudflare
            </PillLink>
          }
        />
      </div>
      <p className="mt-4 max-w-md text-xs leading-5 text-grayscale-10 text-pretty">
        If your own copy outgrows the free plan, you pay Cloudflare directly for
        its paid plan.
      </p>
    </LandingArticle>
  );
}
