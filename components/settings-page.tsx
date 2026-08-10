"use client";

import { CopyIcon, SignOutIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { instant } from "@/lib/instant/client";
import { Button } from "./ui/button";
import { Badge } from "./ui/status";

export function SettingsPage({ user }: { user: { email?: string | null } }) {
  const [copied, setCopied] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const endpoint = `${origin}/mcp`;
  return (
    <div className="mx-auto max-w-4xl p-5 md:p-8">
      <p className="font-mono text-xs text-accent-10">CONNECTIONS</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">
        MCP & account
      </h1>
      <p className="mt-1 text-sm text-grayscale-10">
        Connect an OAuth-capable coding agent without sharing your Instant
        credentials.
      </p>
      <section className="mt-8 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Projectpaper MCP</h2>
            <p className="mt-1 text-sm text-grayscale-10">
              OAuth 2.1 · Streamable HTTP
            </p>
          </div>
          <Badge className="border-green-9/30 bg-green-3 text-green-11">
            Ready
          </Badge>
        </div>
        <div className="mt-5 flex items-center gap-2 rounded-lg border border-grayscale-4 bg-grayscale-1 p-2 pl-3">
          <code className="min-w-0 flex-1 truncate text-xs">{endpoint}</code>
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(endpoint);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            <CopyIcon size={14} />
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <div className="mt-5">
          <p className="text-xs font-medium uppercase tracking-wider text-grayscale-9">
            Available scopes
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {["schema:read", "schema:write", "data:read", "data:write"].map(
              (scope) => (
                <Badge key={scope} className="font-mono">
                  {scope}
                </Badge>
              ),
            )}
          </div>
        </div>
        <p className="mt-5 text-sm leading-6 text-grayscale-10">
          Add the URL to your agent. It will discover OAuth, open Projectpaper
          for consent, then receive a revocable token tied to this account and
          data app.
        </p>
      </section>
      <section className="mt-5 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
        <h2 className="font-semibold">Account</h2>
        <p className="mt-1 text-sm text-grayscale-10">{user.email}</p>
        <Button
          className="mt-5"
          variant="secondary"
          onClick={() => instant.auth.signOut()}
        >
          <SignOutIcon size={15} />
          Sign out
        </Button>
      </section>
    </div>
  );
}
