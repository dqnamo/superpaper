import { LandingArticle } from "@/components/landing-shell";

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

export default function HowItWorksPage() {
  return (
    <LandingArticle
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
              <h2 className="text-sm font-medium leading-6">{step.title}</h2>
              <p className="mt-1 max-w-md text-sm leading-6 text-grayscale-11 text-pretty">
                {step.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </LandingArticle>
  );
}
