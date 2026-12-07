import { cn } from "@/helpers/classname-helper";

/**
 * The Superpaper mark: a sheet with a comet in its top-right corner, the
 * comet's tip concentric with the sheet's corner. Drawn in Paper (the
 * "Superpaper" file, Logomark board); the sheet is 276 × 390, like A4.
 */
const SHEET =
  "M0 40a40 40 0 0 1 40-40h196a40 40 0 0 1 40 40v310a40 40 0 0 1-40 40H40A40 40 0 0 1 0 350Z";
const COMET =
  "M236 26 A14 14 0 0 1 250 40 L250 223.8 Q249.39 230.64 242.26 229.74 Q237.98 228.86 237.72 224.58 L219.17 113.19 L168.82 228.74 Q165.93 235 159.96 231.83 Q156.83 229.24 158 224.68 L188.37 110.15 L52.68 229.47 Q47.52 233.43 43.83 229.7 Q40.14 225.97 44.17 220.85 L165.11 86.61 L50.22 115.59 Q45.65 116.71 43.1 113.55 Q40 107.54 46.29 104.73 L162.44 55.78 L51.26 37.98 Q46.7 37.39 45.87 33.1 Q45.34 26.25 51.34 26 Z";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 276 390"
      aria-hidden="true"
      className={cn("h-7 w-auto shrink-0", className)}
    >
      <path d={SHEET} className="fill-accent-9" />
      <path d={COMET} className="fill-white" />
    </svg>
  );
}

/** The mark with the "Superpaper" wordmark beside it. */
export function Logo({
  className,
  markClassName,
}: {
  className?: string;
  markClassName?: string;
}) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className={markClassName} />
      <span className="font-medium tracking-[-0.03em]">Superpaper</span>
    </span>
  );
}
