import {
  BurgerMenuThreeIcon,
  ClockIcon,
  CodeIcon,
  DatabaseIcon,
  LinkChainHorizontalIcon,
  LogOutRightIcon,
  MultipleCrossCancelIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Link, useLocation } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { auth } from "@/lib/auth/client";
import { Logo } from "./logo";
import { IconButton } from "./ui/button";
import { navItem } from "./ui/nav-item";
import { useWorkspace } from "./workspace-provider";

/** The pages that aren't an entity, under the entities in the sidebar. */
const PAGES = [
  { href: "/schema", label: "Schema", icon: CodeIcon },
  { href: "/history", label: "History", icon: ClockIcon },
  { href: "/settings", label: "MCP & account", icon: LinkChainHorizontalIcon },
];

function NavLink({
  href,
  active,
  icon,
  onNavigate,
  children,
}: {
  href: string;
  active: boolean;
  icon: ComponentProps<typeof PikaIcon>["icon"];
  onNavigate: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      to={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(navItem.base, active ? navItem.active : navItem.idle)}
    >
      <PikaIcon icon={icon} size={16} className="shrink-0" />
      <span className="min-w-0 truncate">{children}</span>
    </Link>
  );
}

/**
 * Persistent workspace chrome: the homepage's sidebar, with the workspace's
 * entities and pages. On a phone it is a drawer under a top bar.
 *
 * Rendered by the workspace layout, so it stays mounted across navigation and
 * pages render into `children`. Routing lives in the App Router; this only
 * highlights the active link.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { user, schema } = useWorkspace();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeEntity = pathname.startsWith("/entities/")
    ? decodeURIComponent(pathname.slice("/entities/".length))
    : undefined;

  const closeDrawer = () => setDrawerOpen(false);

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-5">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          onClick={closeDrawer}
          className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2"
        >
          <Logo className="text-base" markClassName="h-6" />
        </Link>
        <IconButton
          className="-mr-1.5 md:hidden"
          aria-label="Close navigation"
          onClick={closeDrawer}
        >
          <PikaIcon icon={MultipleCrossCancelIcon} size={16} />
        </IconButton>
      </div>
      <nav
        aria-label="Entities"
        className="-mx-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"
      >
        {schema.entities.map((item) => (
          <NavLink
            key={item.name}
            href={`/entities/${encodeURIComponent(item.name)}`}
            active={activeEntity === item.name}
            icon={DatabaseIcon}
            onNavigate={closeDrawer}
          >
            <span className="capitalize">{item.name}</span>
          </NavLink>
        ))}
      </nav>
      <nav aria-label="Workspace" className="-mx-2.5 flex flex-col gap-0.5">
        {PAGES.map((page) => (
          <NavLink
            key={page.href}
            href={page.href}
            active={pathname === page.href}
            icon={page.icon}
            onNavigate={closeDrawer}
          >
            {page.label}
          </NavLink>
        ))}
      </nav>
      <div className="-mx-5 -mb-5 flex items-center gap-2 border-t py-3 pr-3.5 pl-5">
        <span
          title={user.email ?? undefined}
          className="min-w-0 flex-1 truncate text-sm text-grayscale-10"
        >
          {user.email}
        </span>
        <IconButton
          title="Sign out"
          aria-label="Sign out"
          onClick={() => auth.signOut()}
        >
          <PikaIcon icon={LogOutRightIcon} size={16} />
        </IconButton>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh flex-col bg-white md:flex-row">
      <aside className="hidden w-64 shrink-0 border-r md:block">
        {sidebar}
      </aside>
      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-grayscale-12/20"
            onClick={closeDrawer}
          />
          <aside className="relative h-full w-[min(82vw,280px)] border-r bg-white">
            {sidebar}
          </aside>
        </div>
      )}
      <header className="flex h-14 shrink-0 items-center justify-between border-b pr-3 pl-5 md:hidden">
        <Logo className="text-base" markClassName="h-6" />
        <IconButton
          className="size-9"
          aria-label="Open navigation"
          onClick={() => setDrawerOpen(true)}
        >
          <PikaIcon icon={BurgerMenuThreeIcon} size={18} />
        </IconButton>
      </header>
      {/* Pages scroll in here, so a records table can keep its header. */}
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
