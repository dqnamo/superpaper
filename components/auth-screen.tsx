import { CloudIcon } from "@phosphor-icons/react";
import { type FormEvent, useEffect, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { auth as defaultAuth } from "@/lib/auth/client";
import { DEPLOY_URL } from "@/lib/deploy/button";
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

/** Opens Cloudflare's flow that deploys a copy of Superpaper to the visitor's account. */
function DeployButton({ className }: { className?: string }) {
  return (
    <a
      href={DEPLOY_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-b-2 border-grayscale-12 bg-grayscale-12 px-3 text-sm font-medium text-grayscale-0 outline-none transition-[background-color,border-color,transform] duration-150 ease-out hover:border-grayscale-11 hover:bg-grayscale-11 focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 active:scale-[0.97] motion-reduce:transform-none dark:border-grayscale-7 dark:bg-grayscale-7 dark:text-grayscale-12 dark:hover:bg-grayscale-8",
        className,
      )}
    >
      <CloudIcon size={15} weight="fill" />
      Deploy to Cloudflare
    </a>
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
      <section className="hidden border-r border-grayscale-4 bg-grayscale-2 p-12 lg:flex lg:flex-col">
        <Logo className="gap-2.5 text-base" markClassName="h-7" />
        <div className="my-auto flex flex-col items-start gap-4">
          <h1 className="text-sm font-medium">
            A knowledge system shaped like your work.
          </h1>
          <DeployButton />
        </div>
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
            <DeployButton />
          </div>
        </form>
      </section>
    </main>
  );
}
