import { ButtonLink } from "@/components/ui/button";

export function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div>
        <p className="font-mono text-[11px] text-grayscale-9">404</p>
        <h1 className="mt-1 text-xl font-medium tracking-[-0.01em]">
          Page not found
        </h1>
        <ButtonLink className="mt-4" href="/">
          Open Superpaper
        </ButtonLink>
      </div>
    </main>
  );
}
