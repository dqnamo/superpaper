"use client";

import {
  CopyIcon,
  KeyIcon,
  PlusIcon,
  SignOutIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { superlayer } from "@/lib/superlayer/client";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { Button } from "./ui/button";
import { Field } from "./ui/field";
import { Badge, Spinner } from "./ui/status";

type ApiKeySummary = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
};

type CreatedApiKey = {
  key: string;
  apiKey: ApiKeySummary;
};

export function SettingsPage({
  user,
  onAccountDeleted,
}: {
  user: { email?: string | null; refresh_token: string };
  onAccountDeleted: () => Promise<void> | void;
}) {
  const [copied, setCopied] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [keysLoading, setKeysLoading] = useState(true);
  const [keyName, setKeyName] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [created, setCreated] = useState<CreatedApiKey>();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const endpoint = `${origin}/mcp`;

  useEffect(() => {
    let active = true;
    apiRequest<{ apiKeys: ApiKeySummary[] }>(
      user.refresh_token,
      "/api/api-keys",
    )
      .then((result) => {
        if (active) setApiKeys(result.apiKeys);
      })
      .catch((error) => {
        if (active)
          setKeyError(
            error instanceof Error ? error.message : "Could not load API keys.",
          );
      })
      .finally(() => {
        if (active) setKeysLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.refresh_token]);

  async function createKey(event: React.FormEvent) {
    event.preventDefault();
    setKeyBusy(true);
    setKeyError("");
    try {
      const result = await apiRequest<CreatedApiKey>(
        user.refresh_token,
        "/api/api-keys",
        { method: "POST", body: JSON.stringify({ name: keyName }) },
      );
      setCreated(result);
      setApiKeys((current) => [result.apiKey, ...current]);
      setKeyName("");
    } catch (error) {
      setKeyError(
        error instanceof Error ? error.message : "Could not create API key.",
      );
    } finally {
      setKeyBusy(false);
    }
  }

  async function revokeKey(apiKey: ApiKeySummary) {
    if (!window.confirm(`Revoke ${apiKey.name}? This cannot be undone.`))
      return;
    setKeyBusy(true);
    setKeyError("");
    try {
      await apiRequest<{ revoked: true }>(
        user.refresh_token,
        `/api/api-keys/${encodeURIComponent(apiKey.id)}`,
        { method: "DELETE" },
      );
      setApiKeys((current) =>
        current.filter((candidate) => candidate.id !== apiKey.id),
      );
      if (created?.apiKey.id === apiKey.id) setCreated(undefined);
    } catch (error) {
      setKeyError(
        error instanceof Error ? error.message : "Could not revoke API key.",
      );
    } finally {
      setKeyBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl p-5 md:p-8">
      <p className="font-mono text-xs text-accent-10">CONNECTIONS</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">
        MCP & account
      </h1>
      <p className="mt-1 text-sm text-grayscale-10">
        Connect an OAuth-capable coding agent without sharing your Superlayer
        credentials.
      </p>
      <section className="mt-8 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Superpaper MCP</h2>
            <p className="mt-1 text-sm text-grayscale-10">
              OAuth 2.1 or API key · Streamable HTTP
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
          Add the URL to your agent and authenticate with OAuth, or create an
          API key below for a headless connection without a callback.
        </p>
      </section>
      <section className="mt-5 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 font-semibold">
              <KeyIcon size={17} /> API keys
            </h2>
            <p className="mt-1 text-sm leading-6 text-grayscale-10">
              Permanent bearer credentials for MCP and future Superpaper APIs
              and SDKs. Keys have full access and remain active until revoked.
            </p>
          </div>
          <Badge className="shrink-0">Full access</Badge>
        </div>

        <form
          className="mt-5 flex flex-col items-stretch gap-2 sm:flex-row sm:items-end"
          onSubmit={createKey}
        >
          <Field.Root className="min-w-0 flex-1">
            <Field.Label>Key name</Field.Label>
            <Field.Control
              value={keyName}
              onChange={(event) => setKeyName(event.target.value)}
              placeholder="Codex on workstation"
              maxLength={80}
              required
            />
          </Field.Root>
          <Button type="submit" disabled={keyBusy || !keyName.trim()}>
            <PlusIcon size={14} />
            Create key
          </Button>
        </form>

        {created && (
          <div className="mt-5 rounded-lg border border-accent-7 bg-accent-3 p-4">
            <p className="text-sm font-medium text-accent-11">
              Copy this key now. It will not be shown again.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-accent-7 bg-grayscale-1 p-2 pl-3">
              <code className="min-w-0 flex-1 break-all text-xs">
                {created.key}
              </code>
              <Button
                type="button"
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(created.key);
                  setKeyCopied(true);
                  setTimeout(() => setKeyCopied(false), 1200);
                }}
              >
                <CopyIcon size={14} />
                {keyCopied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        )}

        {keyError && <p className="mt-4 text-sm text-red-10">{keyError}</p>}

        <div className="mt-5 border-t border-grayscale-4 pt-4">
          {keysLoading ? (
            <div className="flex items-center gap-2 text-sm text-grayscale-10">
              <Spinner /> Loading API keys…
            </div>
          ) : apiKeys.length ? (
            <ul className="divide-y divide-grayscale-4">
              {apiKeys.map((apiKey) => (
                <li
                  key={apiKey.id}
                  className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {apiKey.name}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-grayscale-9">
                      {apiKey.hint} · Created{" "}
                      {new Date(apiKey.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={keyBusy}
                    aria-label={`Revoke ${apiKey.name}`}
                    onClick={() => revokeKey(apiKey)}
                  >
                    <TrashIcon size={15} />
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-grayscale-10">
              No API keys yet. Create one to connect a headless client.
            </p>
          )}
        </div>
      </section>
      <section className="mt-5 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
        <h2 className="font-semibold">Account</h2>
        <p className="mt-1 text-sm text-grayscale-10">{user.email}</p>
        <Button
          className="mt-5"
          variant="secondary"
          onClick={() => superlayer.auth.signOut()}
        >
          <SignOutIcon size={15} />
          Sign out
        </Button>
        {user.email && (
          <div className="mt-5 flex flex-col items-start gap-3 border-t border-grayscale-4 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-medium">Delete account</h3>
              <p className="mt-1 text-sm leading-6 text-grayscale-10">
                Permanently deletes your database and everything in it, along
                with your API keys and connected apps.
              </p>
            </div>
            <DeleteAccountDialog
              email={user.email}
              refreshToken={user.refresh_token}
              onDeleted={onAccountDeleted}
            />
          </div>
        )}
      </section>
    </div>
  );
}
