import { MultipleCrossCancelIcon } from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/helpers/classname-helper";
import { CardPattern } from "./card-pattern";
import { USE_CASES } from "./landing-samples";
import { type SheetRoom, UseCaseSheet } from "./use-case-sheet";

type Layout = SheetRoom & {
  /** The open card's size against the others'; smaller on a phone. */
  scale: number;
  /** How far each card is from the grid's top-left corner. */
  offsets: { x: number; y: number }[];
};

function measure(grid: HTMLElement): Layout {
  const slots = [...grid.children] as HTMLElement[];
  const scale = grid.offsetWidth < 480 ? 0.75 : 1;
  return {
    scale,
    width: grid.offsetWidth,
    height: grid.offsetHeight,
    cardWidth: slots[0].offsetWidth * scale,
    cardHeight: slots[0].offsetHeight * scale,
    offsets: slots.map((slot) => ({ x: slot.offsetLeft, y: slot.offsetTop })),
  };
}

/**
 * A card for each use case. Choosing one moves it to the top-left corner,
 * hides the rest, and draws its sample tables under it; choosing it again
 * (or Escape) puts everything back.
 */
export function UseCases() {
  const grid = useRef<HTMLUListElement>(null);
  const [layout, setLayout] = useState<Layout>();
  const [open, setOpen] = useState<number>();
  // What the sheet shows, kept while it fades out. A new `id` draws it anew.
  const [shown, setShown] = useState<{ index: number; id: number }>();

  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const update = () => setLayout(measure(element));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (open === undefined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(undefined);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  function toggle(index: number) {
    if (open !== undefined) {
      setOpen(undefined);
      return;
    }
    setOpen(index);
    setShown((last) => ({ index, id: (last?.id ?? 0) + 1 }));
    // The corner may be above the window, or under a phone's top bar.
    const bar = window.matchMedia("(min-width: 48rem)").matches ? 0 : 112;
    const section = grid.current?.closest("section");
    if (section && section.getBoundingClientRect().top < bar) {
      const still = window.matchMedia("(prefers-reduced-motion: reduce)");
      section.scrollIntoView({ behavior: still.matches ? "auto" : "smooth" });
    }
  }

  return (
    <section
      id="use-cases"
      aria-labelledby="use-cases-title"
      className="scroll-mt-32 px-6 pb-12 md:scroll-mt-24 md:px-12 md:pb-24 lg:px-24"
    >
      <h2 id="use-cases-title" className="sr-only">
        Use cases
      </h2>
      <div className="relative max-w-5xl">
        <ul ref={grid} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {USE_CASES.map((item, index) => {
            const isOpen = open === index;
            const offset = layout?.offsets[index];
            return (
              // The card tilts inside its slot, so its edge can't slip out
              // from under the pointer and flicker.
              <li
                key={item.label}
                className={cn(
                  "group relative transition-[translate,scale,opacity,visibility,z-index] duration-[400ms] ease-[cubic-bezier(0.77,0,0.175,1)]",
                  open === undefined && "hover:z-20",
                  shown?.index === index && "z-10 origin-top-left",
                  open !== undefined &&
                    !isOpen &&
                    "invisible scale-95 opacity-0 duration-200 ease-[ease]",
                )}
                style={
                  isOpen && layout && offset
                    ? {
                        translate: `${-offset.x}px ${-offset.y}px`,
                        scale: layout.scale,
                      }
                    : undefined
                }
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls="use-case-sheet"
                  onClick={() => toggle(index)}
                  className={cn(
                    "relative flex aspect-[3/4] w-full cursor-pointer items-end overflow-hidden rounded-2xl p-4 text-left text-sm font-medium text-white outline-none transition-[scale,rotate,box-shadow] duration-200 ease-[ease] focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 lg:max-xl:p-3",
                    isOpen && "shadow-xl",
                    open === undefined &&
                      "group-hover:shadow-xl motion-safe:group-hover:scale-[1.04]",
                    open === undefined &&
                      (index % 2
                        ? "motion-safe:group-hover:rotate-[1.5deg]"
                        : "motion-safe:group-hover:-rotate-[1.5deg]"),
                    item.color,
                  )}
                >
                  <CardPattern pattern={item.pattern} />
                  <span className="relative">{item.label}</span>
                  <PikaIcon
                    icon={MultipleCrossCancelIcon}
                    size={16}
                    className={cn(
                      "absolute right-4 bottom-[18px] transition-opacity duration-200 ease-[ease] lg:max-xl:right-3 lg:max-xl:bottom-3.5",
                      !isOpen && "opacity-0",
                    )}
                  />
                </button>
              </li>
            );
          })}
        </ul>
        <div
          id="use-case-sheet"
          className={cn(
            "absolute inset-x-0 top-0 transition-[opacity,visibility] duration-150 ease-[ease]",
            open === undefined && "invisible opacity-0",
          )}
        >
          {shown && layout && (
            <UseCaseSheet
              key={shown.id}
              useCase={USE_CASES[shown.index]}
              room={layout}
            />
          )}
        </div>
      </div>
    </section>
  );
}
