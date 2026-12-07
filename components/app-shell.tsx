"use client";

import {
  BracketsCurlyIcon,
  ClockCounterClockwiseIcon,
  DatabaseIcon,
  ListIcon,
  PlugsConnectedIcon,
  PlusIcon,
  SignOutIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { auth } from "@/lib/auth/client";
import { useViews } from "@/lib/views/client";
import { ViewDialog } from "./view-dialog";
import { useWorkspace } from "./workspace-provider";

function NavLink({
  href,
  active,
  icon,
  onNavigate,
  children,
}: {
  href: string;
  active: boolean;
  icon: React.ReactNode;
  onNavigate?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-grayscale-10 outline-none focus-visible:ring-2 focus-visible:ring-accent-8",
        active && "bg-grayscale-3 font-medium text-grayscale-12",
        !active && "hover:bg-grayscale-3 hover:text-grayscale-12",
      )}
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </Link>
  );
}

function SectionLabel({
  children,
  action,
  className,
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-1 flex items-center gap-1 pl-2.5 pr-1", className)}>
      <p className="flex-1 text-[11px] font-medium uppercase tracking-wider text-grayscale-9">
        {children}
      </p>
      {action}
    </div>
  );
}

/**
 * Persistent workspace chrome.
 *
 * Rendered by the workspace layout, so it stays mounted across navigation and
 * pages render into `children`. Routing lives in the App Router; this only
 * highlights the active link.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, schema, dataClient } = useWorkspace();
  const { views } = useViews(dataClient);
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [creatingView, setCreatingView] = useState(false);

  const entityHref = (name: string) => `/entities/${encodeURIComponent(name)}`;
  const viewHref = (slug: string) => `/views/${encodeURIComponent(slug)}`;
  const activeEntity = pathname.startsWith("/entities/")
    ? decodeURIComponent(pathname.slice("/entities/".length))
    : undefined;
  const activeViewSlug = pathname.startsWith("/views/")
    ? decodeURIComponent(pathname.slice("/views/".length))
    : undefined;
  const activeView = views.find((view) => view.slug === activeViewSlug);
  const mobileTitle =
    activeView?.name ??
    activeEntity ??
    (pathname === "/schema"
      ? "schema"
      : pathname === "/settings"
        ? "settings"
        : pathname === "/history"
          ? "history"
          : "Superpaper");

  const closeDrawer = () => setDrawerOpen(false);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="grid size-7 place-items-center rounded-lg bg-accent-9 font-mono text-[11px] font-bold text-white">
          S
        </div>
        <span className="text-sm font-semibold tracking-tight">Superpaper</span>
        <button
          type="button"
          className="ml-auto rounded-md p-1 text-grayscale-9 hover:bg-grayscale-3 md:hidden"
          aria-label="Close navigation"
          onClick={closeDrawer}
        >
          <XIcon size={18} />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3">
        <SectionLabel>Build</SectionLabel>
        <NavLink
          href="/schema"
          active={pathname === "/schema"}
          icon={<BracketsCurlyIcon size={16} />}
          onNavigate={closeDrawer}
        >
          Schema
        </NavLink>
        <SectionLabel className="mt-6">Entities</SectionLabel>
        {schema.entities.map((item) => (
          <NavLink
            key={item.name}
            href={entityHref(item.name)}
            active={activeEntity === item.name}
            icon={<DatabaseIcon size={16} />}
            onNavigate={closeDrawer}
          >
            <span className="capitalize">{item.name}</span>
          </NavLink>
        ))}
        <SectionLabel
          className="mt-6"
          action={
            <button
              type="button"
              aria-label="New view"
              title="New view"
              onClick={() => {
                closeDrawer();
                setCreatingView(true);
              }}
              className="rounded-md p-1 text-grayscale-9 outline-none hover:bg-grayscale-3 hover:text-grayscale-12 focus-visible:ring-2 focus-visible:ring-accent-8"
            >
              <PlusIcon size={14} />
            </button>
          }
        >
          Views
        </SectionLabel>
        {views.length === 0 ? (
          <p className="px-2.5 py-1 text-xs text-grayscale-9">
            Save a filtered query as a view.
          </p>
        ) : (
          views.map((view) => (
            <NavLink
              key={view.id}
              href={viewHref(view.slug)}
              active={activeViewSlug === view.slug}
              icon={<SlidersHorizontalIcon size={16} />}
              onNavigate={closeDrawer}
            >
              {view.name}
            </NavLink>
          ))
        )}
      </nav>
      <div className="border-t border-grayscale-4 p-2">
        <NavLink
          href="/history"
          active={pathname === "/history"}
          icon={<ClockCounterClockwiseIcon size={16} />}
          onNavigate={closeDrawer}
        >
          History
        </NavLink>
        <NavLink
          href="/settings"
          active={pathname === "/settings"}
          icon={<PlugsConnectedIcon size={16} />}
          onNavigate={closeDrawer}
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
              await auth.signOut();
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
            onClick={closeDrawer}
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
          <span className="ml-3 truncate text-sm font-semibold capitalize">
            {mobileTitle}
          </span>
        </header>
        <main className="min-w-0">{children}</main>
      </div>
      {creatingView && (
        <ViewDialog
          open
          schema={schema}
          dataClient={dataClient}
          existingViews={views}
          defaultEntity={activeEntity ?? schema.entities[0]?.name}
          onClose={() => setCreatingView(false)}
        />
      )}
    </div>
  );
}
