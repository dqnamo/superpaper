import { type FormEvent, useEffect, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { auth as defaultAuth } from "@/lib/auth/client";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
import { LandingPreview } from "./landing-preview";
import { Logo } from "./logo";
import { Field } from "./ui/field";
import { pill } from "./ui/pill";

export type AuthActions = {
  sendMagicCode: (input: { email: string }) => Promise<unknown>;
  signInWithMagicCode: (input: {
    email: string;
    code: string;
  }) => Promise<unknown>;
};

/** A white pill link that opens in a new tab. */
function PillLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(pill.light, "h-9 px-4", className)}
    >
      {children}
    </a>
  );
}

/**
 * Deploy to Cloudflare (a copy of Superpaper on the visitor's own account)
 * and the source on GitHub.
 */
function ProjectLinks({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-2 md:flex-col", className)}>
      <PillLink href={DEPLOY_URL}>
        <CloudflareLogo className="size-5" />
        Deploy to Cloudflare
      </PillLink>
      <PillLink href={REPO_URL}>
        <GitHubLogo className="size-4" />
        GitHub
      </PillLink>
    </div>
  );
}

const SETUP_GUIDE = "https://github.com/dqnamo/superpaper#deploy-your-own";

/**
 * Whether this deployment can send sign-in codes yet. A fresh deployment
 * (e.g. from the Deploy to Cloudflare button) can't until its owner sets up
 * Email Sending, so the sign-in screen explains how.
 */
function useEmailReady() {
  const [ready, setReady] = useState(true);
  useEffect(() => {
    let active = true;
    fetch("/api/setup")
      .then((response) => (response.ok ? response.json() : undefined))
      .then((body: { email?: boolean } | undefined) => {
        if (active && body?.email === false) setReady(false);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return ready;
}

function EmailSetupNotice() {
  return (
    <div
      role="note"
      className="mb-8 wrap-anywhere rounded-xl border border-accent-6 bg-accent-2 p-4 text-sm leading-6 text-grayscale-11"
    >
      <p className="font-semibold text-grayscale-12">
        One step left: email for sign-in codes
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          In Cloudflare, onboard a domain under{" "}
          <b>Email Service → Email Sending</b>.
        </li>
        <li>
          On the Free plan, verify your own address under{" "}
          <b>Destination addresses</b>.
        </li>
        <li>
          On this Worker, add the variable <code>EMAIL_FROM_ADDRESS</code>, e.g.{" "}
          <code>login@yourdomain.com</code>.
        </li>
      </ol>
      <a
        href={SETUP_GUIDE}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-block font-medium text-accent-11 underline underline-offset-2"
      >
        Setup guide
      </a>
    </div>
  );
}

export function AuthScreen({
  auth = defaultAuth,
}: {
  auth?: AuthActions;
} = {}) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const emailReady = useEmailReady();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!sent) {
        await auth.sendMagicCode({ email });
        setSent(true);
      } else {
        await auth.signInWithMagicCode({ email, code });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh bg-grayscale-1 md:flex">
      {/* The sidebar; on a phone, the whole page. */}
      <aside className="flex min-h-dvh flex-col p-6 md:sticky md:top-0 md:h-dvh md:min-h-0 md:w-64 md:shrink-0 md:overflow-y-auto md:border-r md:border-grayscale-4 md:p-5">
        <Logo className="gap-2.5 text-base" markClassName="h-7" />
        <form
          onSubmit={submit}
          className="mx-auto my-auto w-full max-w-sm py-10 md:my-0"
        >
          {!emailReady && <EmailSetupNotice />}
          <h2 className="text-xl font-medium tracking-[-0.01em]">
            {sent ? "Check your inbox" : "Welcome back"}
          </h2>
          <p className="mt-1.5 text-sm text-grayscale-11">
            {sent
              ? `Enter the code sent to ${email}.`
              : "Sign in with a one-time email code."}
          </p>
          <div className="mt-6 flex flex-col gap-4">
            <Field.Root>
              <Field.Label>Email</Field.Label>
              <Field.Control
                className={pill.input}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={sent}
                required
                autoFocus={!sent}
                placeholder="you@example.com"
              />
            </Field.Root>
            {sent && (
              <Field.Root>
                <Field.Label>Six-digit code</Field.Label>
                <Field.Control
                  className={pill.input}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  required
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                />
              </Field.Root>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-2xl bg-red-3 px-4 py-2.5 text-sm text-red-11"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !email || (sent && !code)}
              className={cn(pill.dark, "mt-1 h-10 w-full cursor-pointer")}
            >
              {busy ? "Working…" : sent ? "Sign in" : "Send magic code"}
            </button>
            {sent && (
              <button
                type="button"
                className="text-sm text-grayscale-10 hover:text-grayscale-12"
                onClick={() => {
                  setSent(false);
                  setCode("");
                }}
              >
                Use another email
              </button>
            )}
          </div>
        </form>
        <ProjectLinks className="mt-auto" />
      </aside>
      <section className="sticky top-0 hidden h-dvh min-w-0 flex-1 flex-col overflow-hidden md:flex">
        {/* Centred in the space above the preview. */}
        <div className="flex flex-1 flex-col items-start justify-center px-12">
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
        </div>
        <LandingPreview className="ml-12 h-[52%] shrink-0" />
      </section>
    </main>
  );
}
