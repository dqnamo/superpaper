import { notFound } from "next/navigation";
import { E2EHarness } from "@/components/e2e-harness";

const views = new Set([
  "auth",
  "schema",
  "entity",
  "settings",
  "client",
  "view",
  "consent",
]);

export default async function E2EPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    entity?: string;
    error?: string;
    appId?: string;
    refreshToken?: string;
    probeTitle?: string;
    relations?: string;
    slug?: string;
    redirect?: string;
  }>;
}) {
  if (process.env.E2E_TESTING !== "1") notFound();
  const params = await searchParams;
  const view = views.has(params.view ?? "") ? params.view : "entity";
  return (
    <E2EHarness
      view={
        view as
          | "auth"
          | "schema"
          | "entity"
          | "settings"
          | "client"
          | "view"
          | "consent"
      }
      entity={params.entity ?? "notes"}
      queryError={params.error === "1"}
      appId={params.appId}
      refreshToken={params.refreshToken}
      probeTitle={params.probeTitle}
      seedRelations={params.relations === "1"}
      viewSlug={params.slug}
      redirect={params.redirect}
    />
  );
}
