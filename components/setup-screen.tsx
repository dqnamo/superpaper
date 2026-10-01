export function SetupScreen() {
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="w-full max-w-lg rounded-2xl border border-grayscale-4 bg-grayscale-2 p-8 shadow-sm">
        <div className="mb-8 flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-xl bg-accent-9 font-mono text-sm font-bold text-white">
            P
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Projectpaper</h1>
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">
          Connect the control database
        </h2>
        <p className="mt-2 text-sm leading-6 text-grayscale-10">
          The app is built, but it needs an Superlayer control app and the
          server secrets before sign-in and tenant provisioning can run.
        </p>
        <pre className="mt-6 overflow-x-auto rounded-xl border border-grayscale-4 bg-grayscale-1 p-4 font-mono text-xs leading-6 text-grayscale-11">
          pnpm superlayer init{`\n`}cp .env.example .env.local
        </pre>
      </section>
    </main>
  );
}
