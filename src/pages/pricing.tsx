import { CheckIcon } from "@phosphor-icons/react";
import { LandingArticle, ProjectLinks } from "@/components/landing-shell";

const INCLUDED = [
  "Every feature, with the full source code",
  "Your data stays in your own Cloudflare account",
  "Runs on Cloudflare's Workers Free plan",
  "MIT licence",
];

export default function PricingPage() {
  return (
    <LandingArticle
      title="Pricing"
      intro="Superpaper is open source. Run your own copy for free."
    >
      <section className="max-w-md rounded-2xl border border-grayscale-5 p-6">
        <h2 className="text-sm font-medium">Run your own</h2>
        <p className="mt-2 text-2xl font-medium tracking-[-0.02em]">$0</p>
        <ul className="mt-5 mb-6 flex flex-col gap-2.5 text-sm text-grayscale-11">
          {INCLUDED.map((item) => (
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
        <ProjectLinks />
      </section>
      <p className="mt-4 max-w-md text-xs leading-5 text-grayscale-10 text-pretty">
        If you outgrow the free plan, you pay Cloudflare directly for its paid
        plan.
      </p>
    </LandingArticle>
  );
}
