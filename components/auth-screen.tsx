import { type FormEvent, useEffect, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { auth as defaultAuth } from "@/lib/auth/client";
import { DEPLOY_URL, REPO_URL } from "@/lib/deploy/button";
import { CloudflareLogo, GitHubLogo } from "./brand-icons";
import { LandingPreview } from "./landing-preview";
import { Logo } from "./logo";
import { Button } from "./ui/button";
import { Field } from "./ui/field";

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
      className={cn(
        // A white button: a top highlight and a faint bottom edge inside, a
        // soft lift outside, and it presses in when clicked.
        "inline-flex h-9 items-center justify-center gap-2 rounded-full border border-grayscale-5 bg-linear-to-b from-white to-grayscale-2 px-4 text-sm font-medium text-grayscale-12 outline-none",
        "shadow-[inset_0_1px_0_rgb(255_255_255),inset_0_-1px_0_rgb(0_0_0/0.04),0_1px_2px_rgb(0_0_0/0.06),0_3px_8px_-3px_rgb(0_0_0/0.1)]",
        "transition-[background-color,box-shadow,transform] duration-150 ease-out hover:to-grayscale-1 focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.08)] motion-reduce:transform-none",
        "dark:border-grayscale-6 dark:from-grayscale-4 dark:to-grayscale-3 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_1px_2px_rgb(0_0_0/0.3)]",
        className,
      )}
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
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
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
      className="mb-8 rounded-xl border border-accent-6 bg-accent-2 p-4 text-sm leading-6 text-grayscale-11"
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
    <main className="grid min-h-screen grid-cols-1 bg-grayscale-1 lg:grid-cols-[1.1fr_0.9fr]">
      <section className="sticky top-0 hidden h-dvh overflow-hidden border-r border-grayscale-4 lg:flex lg:flex-col">
        <Logo className="gap-2.5 px-12 pt-12 text-base" markClassName="h-7" />
        {/* Centred in the space between the logo and the preview. */}
        <div className="flex flex-1 flex-col items-start justify-center gap-5 px-12">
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
        <LandingPreview className="ml-12 h-[52%] shrink-0" />
      </section>
      <section className="grid place-items-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm">
          {!emailReady && <EmailSetupNotice />}
          <Logo
            className="mb-10 gap-2.5 text-base lg:hidden"
            markClassName="h-7"
          />
          <h2 className="text-2xl font-semibold tracking-tight">
            {sent ? "Check your inbox" : "Welcome back"}
          </h2>
          <p className="mt-2 text-sm text-grayscale-10">
            {sent
              ? `Enter the code sent to ${email}.`
              : "Sign in with a one-time email code."}
          </p>
          <div className="mt-7 flex flex-col gap-4">
            <Field.Root>
              <Field.Label>Email</Field.Label>
              <Field.Control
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
                className="rounded-lg bg-red-3 px-3 py-2 text-sm text-red-10"
              >
                {error}
              </p>
            )}
            <Button
              type="submit"
              disabled={busy || !email || (sent && !code)}
              className="w-full"
            >
              {busy ? "Working…" : sent ? "Sign in" : "Send magic code"}
            </Button>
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
          <div className="mt-12 border-t border-grayscale-4 pt-6 lg:hidden">
            <ProjectLinks />
          </div>
        </form>
      </section>
    </main>
  );
}
