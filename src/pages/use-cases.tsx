import { USE_CASES } from "@/components/landing-samples";
import { LandingArticle } from "@/components/landing-shell";

export default function UseCasesPage() {
  return (
    <LandingArticle
      title="Use cases"
      intro="Your tables can be anything. Here are some ways to set them up."
    >
      <ul className="grid gap-x-8 border-t border-grayscale-4 sm:grid-cols-2">
        {USE_CASES.map((item) => (
          <li key={item.label} className="border-b border-grayscale-4 py-6">
            <h2 className="flex items-center gap-2 text-sm font-medium leading-6">
              <span aria-hidden="true">{item.emoji}</span>
              {item.label}
            </h2>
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
    </LandingArticle>
  );
}
