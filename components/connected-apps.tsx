import { PlugsConnectedIcon, TrashIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import type { OAuthScope, RedirectTarget } from "@/lib/oauth/core";
import { Button } from "./ui/button";
import { Spinner } from "./ui/status";

type ConnectedApp = {
  clientId: string;
  name?: string;
  destination?: RedirectTarget;
  scopes: OAuthScope[];
  connectedAt: string;
  lastUsedAt?: string;
};

function accessLabel(scopes: OAuthScope[]) {
  const can = (scope: OAuthScope) => scopes.includes(scope);
  if (can("schema:write") && can("data:write"))
    return "Can change records and structure";
  if (can("schema:write")) return "Can change structure";
  if (can("data:write")) return "Can change records";
  return "Read only";
}

/** Apps choose their own names, so the address says which one it really is. */
function addressLabel(target?: RedirectTarget) {
  if (!target) return;
  if (target.kind === "web") return target.host;
  return target.kind === "loopback"
    ? "On a computer"
    : `On a device (${target.scheme}://)`;
}

export function ConnectedApps({ token }: { token: string }) {
  const [apps, setApps] = useState<ConnectedApp[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest<{ apps: ConnectedApp[] }>(token, "/api/connected-apps")
      .then((result) => {
        if (active) setApps(result.apps);
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error
              ? caught.message
              : "Could not load connected apps.",
          );
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function disconnect(app: ConnectedApp) {
    if (
      !window.confirm(
        `Disconnect ${app.name ?? "this app"}? It is signed out everywhere and has to ask for access again.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await apiRequest<{ disconnected: true }>(
        token,
        `/api/connected-apps/${encodeURIComponent(app.clientId)}`,
        { method: "DELETE" },
      );
      setApps((current) =>
        current?.filter((candidate) => candidate.clientId !== app.clientId),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not disconnect the app.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-5 rounded-xl border border-grayscale-4 bg-grayscale-2 p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <PlugsConnectedIcon size={17} /> Connected apps
      </h2>
      <p className="mt-1 text-sm leading-6 text-grayscale-10">
        Apps and agents you allowed into your workspace. Websites on this list
        can sign you in again without asking.
      </p>
      {error && <p className="mt-4 text-sm text-red-10">{error}</p>}
      <div className="mt-5 border-t border-grayscale-4 pt-4">
        {apps?.length ? (
          <ul className="divide-y divide-grayscale-4">
            {apps.map((app) => (
              <li
                key={app.clientId}
                className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {app.name ?? "Unnamed app"}
                  </p>
                  <p className="mt-0.5 break-words text-xs leading-5 text-grayscale-9">
                    {[
                      addressLabel(app.destination),
                      accessLabel(app.scopes),
                      `Last used ${new Date(
                        app.lastUsedAt ?? app.connectedAt,
                      ).toLocaleDateString()}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Disconnect ${app.name ?? "unnamed app"}`}
                  onClick={() => disconnect(app)}
                >
                  <TrashIcon size={15} />
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        ) : apps ? (
          <p className="text-sm text-grayscale-10">No connected apps.</p>
        ) : error ? null : (
          <div className="flex items-center gap-2 text-sm text-grayscale-10">
            <Spinner /> Loading connected apps…
          </div>
        )}
      </div>
    </section>
  );
}
