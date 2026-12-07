import { ButtonLink } from "@/components/ui/button";

export function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div>
        <p className="font-mono text-xs text-accent-10">404</p>
        <h1 className="mt-1 text-lg font-semibold">Page not found</h1>
        <ButtonLink className="mt-4" href="/">
          Open Superpaper
        </ButtonLink>
      </div>
    </main>
  );
}
