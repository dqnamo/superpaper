"use client";

import {
  BracketsCurlyIcon,
  DatabaseIcon,
  ListIcon,
  PlugsConnectedIcon,
  SignOutIcon,
  XIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { instant } from "@/lib/instant/client";
import type { DataClient } from "@/lib/instant/data-client";
import type { SchemaSpec } from "@/lib/schema/spec";
import type { AppRoute } from "./app-root";
import { EntityPage } from "./entity-page";
import { SchemaPage } from "./schema-page";
import { SettingsPage } from "./settings-page";

type User = { id: string; email?: string | null; refresh_token: string };

function NavLink({
  href,
  active,
  icon,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-grayscale-10 outline-none focus-visible:ring-2 focus-visible:ring-accent-8",
        active && "bg-grayscale-3 font-medium text-grayscale-12",
        !active && "hover:bg-grayscale-3 hover:text-grayscale-12",
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

export function AppShell({
  user,
  schema,
  dataClient,
  onSchemaChange,
  route,
}: {
  user: User;
  schema: SchemaSpec;
  dataClient: DataClient;
  onSchemaChange: (schema: SchemaSpec) => void;
  route: AppRoute;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const selectedEntity =
    route.kind === "entity"
      ? route.entity
      : route.kind === "schema" || route.kind === "settings"
        ? undefined
        : schema.entities[0]?.name;
  const entity =
    schema.entities.find((candidate) => candidate.name === selectedEntity) ??
    schema.entities[0];

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="grid size-7 place-items-center rounded-lg bg-accent-9 font-mono text-[11px] font-bold text-white">
          P
        </div>
        <span className="text-sm font-semibold tracking-tight">
          Projectpaper
        </span>
        <button
          type="button"
          className="ml-auto rounded-md p-1 text-grayscale-9 hover:bg-grayscale-3 md:hidden"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        >
          <XIcon size={18} />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3">
        <p className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-wider text-grayscale-9">
          Build
        </p>
        <NavLink
          href="/schema"
          active={route.kind === "schema"}
          icon={<BracketsCurlyIcon size={16} />}
        >
          Schema
        </NavLink>
        <p className="mb-1 mt-6 px-2.5 text-[11px] font-medium uppercase tracking-wider text-grayscale-9">
          Entities
        </p>
        {schema.entities.map((item) => (
          <NavLink
            key={item.name}
            href={`/entities/${item.name}`}
            active={route.kind === "entity" && entity?.name === item.name}
            icon={<DatabaseIcon size={16} />}
          >
            <span className="capitalize">{item.name}</span>
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-grayscale-4 p-2">
        <NavLink
          href="/settings"
          active={route.kind === "settings"}
          icon={<PlugsConnectedIcon size={16} />}
        >
          MCP & account
        </NavLink>
        <div className="mt-2 flex items-center gap-2 px-2.5 py-2">
          <div className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-3 text-xs font-semibold text-accent-11">
            {user.email?.slice(0, 1).toUpperCase() ?? "U"}
          </div>
          <span className="min-w-0 flex-1 truncate text-xs text-grayscale-10">
            {user.email}
          </span>
          <button
            type="button"
            title="Sign out"
            aria-label="Sign out"
            className="rounded-md p-1.5 text-grayscale-9 hover:bg-grayscale-3 hover:text-grayscale-12"
            onClick={async () => {
              await dataClient.auth.signOut().catch(() => undefined);
              await instant.auth.signOut();
            }}
          >
            <SignOutIcon size={15} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-grayscale-1 md:grid md:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="hidden border-r border-grayscale-4 bg-grayscale-2 md:block">
        {sidebar}
      </aside>
      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/30"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative h-full w-[min(82vw,280px)] border-r border-grayscale-4 bg-grayscale-2">
            {sidebar}
          </aside>
        </div>
      )}
      <div className="min-w-0">
        <header className="flex h-12 items-center border-b border-grayscale-4 px-4 md:hidden">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setDrawerOpen(true)}
            className="rounded-md p-1.5 text-grayscale-10 hover:bg-grayscale-3"
          >
            <ListIcon size={19} />
          </button>
          <span className="ml-3 text-sm font-semibold capitalize">
            {route.kind === "entity" ? entity?.name : route.kind}
          </span>
        </header>
        <main className="min-w-0">
          {route.kind === "schema" && (
            <SchemaPage
              schema={schema}
              refreshToken={user.refresh_token}
              onSchemaChange={onSchemaChange}
            />
          )}
          {route.kind === "settings" && <SettingsPage user={user} />}
          {route.kind === "entity" && entity && (
            <EntityPage
              key={entity.name}
              entity={entity}
              schema={schema}
              dataClient={dataClient}
            />
          )}
        </main>
      </div>
    </div>
  );
}
