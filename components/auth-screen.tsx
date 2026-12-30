import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { auth as defaultAuth } from "@/lib/auth/client";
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

/** The sign-in page: an email address, then the code sent to it. */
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
    <main className="grid min-h-dvh place-items-center bg-grayscale-1 p-6">
      <form onSubmit={submit} className="w-full max-w-sm">
        {!emailReady && <EmailSetupNotice />}
        <Link
          to="/"
          className="mb-10 inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2"
        >
          <Logo className="gap-2.5 text-base" markClassName="h-7" />
        </Link>
        <h1 className="text-xl font-medium tracking-[-0.01em]">
          {sent ? "Check your inbox" : "Welcome back"}
        </h1>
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
    </main>
  );
}
