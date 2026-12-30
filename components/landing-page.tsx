import { LandingPreview } from "./landing-preview";
import { LandingShell, ProjectLinks } from "./landing-shell";

/** The homepage for signed-out visitors: the pitch and a glimpse of a workspace. */
export function LandingPage() {
  return (
    <LandingShell>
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
          <ProjectLinks />
        </div>
        <LandingPreview className="ml-6 h-[52%] shrink-0 max-md:h-[480px] md:ml-12 lg:ml-24" />
      </main>
    </LandingShell>
  );
}
