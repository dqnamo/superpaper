import { useSearchParams } from "react-router";
import { E2EHarness } from "@/components/e2e-harness";

type View = "auth" | "schema" | "entity" | "settings" | "view" | "consent";

const views = new Set<string>([
  "auth",
  "schema",
  "entity",
  "settings",
  "view",
  "consent",
]);

/** The Playwright harness (tests/e2e). Only routed in dev and e2e builds. */
export default function E2EPage() {
  const [params] = useSearchParams();
  const requested = params.get("view") ?? "";
  const view = (views.has(requested) ? requested : "entity") as View;
  return (
    <E2EHarness
      view={view}
      entity={params.get("entity") ?? "notes"}
      queryError={params.get("error") === "1"}
      seedRelations={params.get("relations") === "1"}
      viewSlug={params.get("slug") ?? undefined}
      redirect={params.get("redirect") ?? undefined}
    />
  );
}
