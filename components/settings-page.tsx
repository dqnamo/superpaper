import {
  CopyCopiedIcon,
  CopyIcon,
  DeleteDustbin01Icon,
  LogOutRightIcon,
  PlusIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { apiRequest } from "@/lib/api-client";
import { auth } from "@/lib/auth/client";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { Button } from "./ui/button";
import { AlertDialog } from "./ui/dialog";
import { Field } from "./ui/field";
import { ErrorNote, Page } from "./ui/page";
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

/** A group of settings: what it is on the left, its controls on the right. */
function SettingsSection({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-x-12 gap-y-5 border-t py-8 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <div className="max-w-md">
        <h2 className="text-sm font-medium leading-6">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-grayscale-11 text-pretty">
          {intro}
        </p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A value to copy, with the button that copies it. */
function CopyField({ value, wrap }: { value: string; wrap?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      className={cn(
        "flex items-center gap-2 bg-grayscale-2 py-1 pr-1 pl-4",
        wrap ? "rounded-2xl" : "rounded-full",
      )}
    >
      <code
        className={cn(
          "min-w-0 flex-1 text-xs",
          wrap ? "break-all py-1.5 leading-5" : "truncate",
        )}
      >
        {value}
      </code>
      <Button
        className="bg-white hover:bg-grayscale-3"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        <PikaIcon icon={copied ? CopyCopiedIcon : CopyIcon} size={14} />
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function SettingsPage({
  user,
  onAccountDeleted,
}: {
  user: { email?: string | null; token: string };
  onAccountDeleted: () => Promise<void> | void;
}) {
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [keysLoading, setKeysLoading] = useState(true);
  const [keyName, setKeyName] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [created, setCreated] = useState<CreatedApiKey>();
  const [revoking, setRevoking] = useState<ApiKeySummary>();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const endpoint = `${origin}/mcp`;

  useEffect(() => {
    let active = true;
    apiRequest<{ apiKeys: ApiKeySummary[] }>(user.token, "/api/api-keys")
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
  }, [user.token]);

  async function createKey(event: React.FormEvent) {
    event.preventDefault();
    setKeyBusy(true);
    setKeyError("");
    try {
      const result = await apiRequest<CreatedApiKey>(
        user.token,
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
    setRevoking(undefined);
    setKeyBusy(true);
    setKeyError("");
    try {
      await apiRequest<{ revoked: true }>(
        user.token,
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
    <Page
      title="MCP & account"
      intro="Connect your agents to this database, and manage your account."
    >
      <div className="mt-8">
        <SettingsSection
          title="Superpaper MCP"
          intro="Add this address to your agent and sign in with OAuth, or use an API key if it can't open a browser."
        >
          <CopyField value={endpoint} />
          <div className="mt-3 flex flex-wrap gap-1">
            {["schema:read", "schema:write", "data:read", "data:write"].map(
              (scope) => (
                <Badge
                  key={scope}
                  className="bg-grayscale-2 font-mono text-[11px] font-normal"
                >
                  {scope}
                </Badge>
              ),
            )}
          </div>
          <p className="mt-3 text-xs text-grayscale-10">
            OAuth 2.1 or API key · Streamable HTTP
          </p>
        </SettingsSection>
        <SettingsSection
          title="API keys"
          intro="Permanent keys for MCP and the Superpaper API. Each has full access until you revoke it."
        >
          <form className="flex items-end gap-2" onSubmit={createKey}>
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
            <Button
              type="submit"
              className="h-9"
              disabled={keyBusy || !keyName.trim()}
            >
              <PikaIcon icon={PlusIcon} size={14} />
              Create key
            </Button>
          </form>

          {created && (
            <div className="mt-5">
              <p className="mb-2 text-sm font-medium text-accent-11">
                Copy this key now. It will not be shown again.
              </p>
              <CopyField value={created.key} wrap />
            </div>
          )}

          {keyError && <ErrorNote className="mt-5">{keyError}</ErrorNote>}

          <div className="mt-5">
            {keysLoading ? (
              <div className="flex items-center gap-2 text-sm text-grayscale-10">
                <Spinner /> Loading API keys…
              </div>
            ) : apiKeys.length ? (
              <ul className="divide-y border-t">
                {apiKeys.map((apiKey) => (
                  <li key={apiKey.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {apiKey.name}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-grayscale-9">
                        {apiKey.hint} · Created{" "}
                        {new Date(apiKey.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <Button
                      variant="quiet"
                      disabled={keyBusy}
                      aria-label={`Revoke ${apiKey.name}`}
                      onClick={() => setRevoking(apiKey)}
                    >
                      Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-grayscale-10">No API keys yet.</p>
            )}
          </div>
        </SettingsSection>
        <SettingsSection title="Account" intro={user.email}>
          <Button onClick={() => auth.signOut()}>
            <PikaIcon icon={LogOutRightIcon} size={14} />
            Sign out
          </Button>
        </SettingsSection>
        {user.email && (
          <SettingsSection
            title="Delete account"
            intro="Permanently deletes your database and everything in it, along with your API keys and connected apps."
          >
            <DeleteAccountDialog
              email={user.email}
              refreshToken={user.token}
              onDeleted={onAccountDeleted}
            />
          </SettingsSection>
        )}
      </div>
      <AlertDialog.Root
        open={Boolean(revoking)}
        onOpenChange={(open) => {
          if (!open) setRevoking(undefined);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop />
          <AlertDialog.Popup>
            <div className="p-5">
              <AlertDialog.Title>Revoke {revoking?.name}?</AlertDialog.Title>
              <AlertDialog.Description className="mt-2">
                Anything that uses this key stops working. This cannot be
                undone.
              </AlertDialog.Description>
            </div>
            <AlertDialog.Actions>
              <AlertDialog.Close render={<Button variant="quiet" />}>
                Cancel
              </AlertDialog.Close>
              <Button
                variant="danger"
                onClick={() => revoking && revokeKey(revoking)}
              >
                <PikaIcon icon={DeleteDustbin01Icon} size={14} />
                Revoke key
              </Button>
            </AlertDialog.Actions>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </Page>
  );
}
