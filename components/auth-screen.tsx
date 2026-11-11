"use client";

import { type FormEvent, useState } from "react";
import { auth as defaultAuth } from "@/lib/auth/client";
import { Button } from "./ui/button";
import { Field } from "./ui/field";

export type AuthActions = {
  sendMagicCode: (input: { email: string }) => Promise<unknown>;
  signInWithMagicCode: (input: {
    email: string;
    code: string;
  }) => Promise<unknown>;
};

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
      <section className="hidden border-r border-grayscale-4 bg-grayscale-2 p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-xl bg-accent-9 font-mono text-sm font-bold text-white">
            S
          </div>
          <span className="font-semibold">Superpaper</span>
        </div>
        <div className="max-w-xl">
          <p className="font-mono text-xs uppercase tracking-[0.16em] text-accent-10">
            Your data, in its own database
          </p>
          <h1 className="mt-4 text-5xl font-semibold leading-[1.05] tracking-[-0.04em]">
            A knowledge system shaped like your work.
          </h1>
          <p className="mt-5 max-w-md text-base leading-7 text-grayscale-10">
            Define the things you care about, then manage them as clear,
            connected tables. Your coding agents can work with the same data
            through MCP.
          </p>
        </div>
        <p className="text-xs text-grayscale-9">
          Synced to this browser, so it opens instantly and works offline.
        </p>
      </section>
      <section className="grid place-items-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="grid size-9 place-items-center rounded-xl bg-accent-9 font-mono text-sm font-bold text-white">
              S
            </div>
            <span className="font-semibold">Superpaper</span>
          </div>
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
        </form>
      </section>
    </main>
  );
}
