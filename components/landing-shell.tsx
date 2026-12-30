import {
  ArrowRightIcon,
  CurrencySignDollarIcon,
  GridDashboard02Icon,
  HomeIcon,
} from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { Logo } from "./logo";
import { pill } from "./ui/pill";

/** The homepage sections in the sidebar, in order. Each `id` is an element's. */
const SECTIONS = [
  { id: "home", label: "Home", icon: HomeIcon },
  { id: "use-cases", label: "Use cases", icon: GridDashboard02Icon },
  { id: "pricing", label: "Pricing", icon: CurrencySignDollarIcon },
];

/** The section being read: the last to pass a quarter of the way down the window. */
function useCurrentSection() {
  const [current, setCurrent] = useState(SECTIONS[0].id);
  useEffect(() => {
    // The page renders after the browser looks for the address's #section.
    const target = window.location.hash.slice(1);
    if (SECTIONS.some((section) => section.id === target))
      document.getElementById(target)?.scrollIntoView();

    const update = () => {
      const { scrollHeight } = document.documentElement;
      const atEnd = window.scrollY + window.innerHeight >= scrollHeight - 2;
      const passed = SECTIONS.filter(({ id }) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top <= window.innerHeight * 0.25;
      });
      // The last section may be too short to get that far.
      // At the top, a tall window already shows the second one.
      const section =
        window.scrollY <= 0
          ? SECTIONS[0]
          : atEnd
            ? SECTIONS.at(-1)
            : passed.at(-1);
      setCurrent((section ?? SECTIONS[0]).id);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return current;
}

const navItem =
  "flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-sm outline-none transition-colors duration-150 ease-[ease] focus-visible:ring-2 focus-visible:ring-accent-8";
const navIdle =
  "text-grayscale-10 hover:bg-grayscale-2 hover:text-grayscale-12";

/**
 * The homepage's chrome: a sidebar that jumps between its sections, and a
 * sign-in button. On a phone it is a top bar, with the sections in a second row.
 */
export function LandingShell({ children }: { children: ReactNode }) {
  const current = useCurrentSection();
  return (
    <div className="min-h-dvh bg-white md:flex">
      <aside className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-y-3 border-b border-grayscale-3! bg-white px-6 py-4 md:h-dvh md:w-64 md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:justify-start md:gap-y-6 md:border-r md:border-b-0 md:p-5">
        <Logo className="text-base" markClassName="h-6" />
        <nav
          aria-label="Main"
          className="order-last -mx-2.5 flex w-[calc(100%+1.25rem)] gap-0.5 overflow-x-auto md:order-none md:flex-1 md:flex-col md:overflow-y-auto"
        >
          {SECTIONS.map(({ id, label, icon }) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={current === id ? "location" : undefined}
              className={cn(
                navItem,
                current === id
                  ? "bg-grayscale-2 font-medium text-grayscale-12"
                  : navIdle,
              )}
            >
              <PikaIcon icon={icon} size={16} className="max-md:hidden" />
              {label}
            </a>
          ))}
        </nav>
        <Link
          to="/sign-in"
          className={cn(
            pill.blue,
            "h-8 px-3.5 md:-mx-2.5 md:h-9 md:justify-between md:px-4",
          )}
        >
          Sign in
          <PikaIcon icon={ArrowRightIcon} size={16} />
        </Link>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
