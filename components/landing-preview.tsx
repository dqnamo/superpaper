import { useState } from "react";
import { cn } from "@/helpers/classname-helper";
import {
  type ColumnKind,
  type SampleColumn,
  STATUS_TONES,
  USE_CASES,
} from "./landing-samples";

/**
 * A glimpse of a workspace on the landing page: "For …" use cases, each a
 * few sample tables behind angled folder tabs, running off the panel's
 * right and bottom edges. Decorative, apart from switching.
 */

const TONES = {
  blue: "bg-accent-3 text-accent-11",
  green: "bg-green-3 text-green-11",
  red: "bg-red-3 text-red-11",
  gray: "bg-grayscale-3 text-grayscale-11",
} as const;

const WIDTHS: Record<ColumnKind, string> = {
  text: "minmax(200px,2fr)",
  muted: "minmax(110px,1fr)",
  tags: "minmax(150px,1.3fr)",
  status: "minmax(120px,1fr)",
};

function CellContent({ value, kind }: { value: string; kind: ColumnKind }) {
  switch (kind) {
    case "text":
      return <span className="truncate text-grayscale-12">{value}</span>;
    case "tags":
      return (
        <span className="flex gap-1">
          {value.split(", ").map((tag) => (
            <span
              key={tag}
              className="rounded-md border border-grayscale-4 bg-grayscale-2 px-1.5 py-px text-xs text-grayscale-11"
            >
              {tag}
            </span>
          ))}
        </span>
      );
    case "status":
      return (
        <span
          className={cn(
            "rounded-full px-2 py-px text-xs font-medium",
            TONES[STATUS_TONES[value] ?? "gray"],
          )}
        >
          {value}
        </span>
      );
    default:
      return <span className="truncate text-grayscale-10">{value}</span>;
  }
}

const kindOf = (column: SampleColumn): ColumnKind => column.kind ?? "text";

/**
 * The right side of a folder tab: the top edge rounds off into a 45° slope,
 * which curves out again into the bottom edge. Fill, then the border along the top and slope (and,
 * for tabs behind, along the bottom).
 */
function TabSlope({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 48 36" aria-hidden="true" className="h-9 w-12 shrink-0">
      <path
        d="M0 0 H2 Q7 0 10.54 3.54 L39.46 32.46 Q43 36 48 36 H0 Z"
        className={active ? "fill-grayscale-0" : "fill-grayscale-2"}
      />
      <path
        d="M0 0.5 H2 Q6.8 0.5 10.2 3.9 L39.1 32.8 Q42.8 35.5 48 35.5"
        fill="none"
        className="stroke-grayscale-5"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
      {!active && (
        <path
          d="M0 35.5 H48"
          className="stroke-grayscale-5"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function LandingPreview({ className }: { className?: string }) {
  const [useCase, setUseCase] = useState(0);
  const [active, setActive] = useState(0);
  const tables = USE_CASES[useCase].tables;
  const table = tables[active] ?? tables[0];
  const columns = `48px ${table.columns
    .map((column) => column.width ?? WIDTHS[kindOf(column)])
    .join(" ")}`;
  return (
    <div className={cn("flex min-h-0 flex-col", className)} aria-hidden="true">
      <div className="mb-6 flex flex-wrap gap-1.5 pr-12">
        {USE_CASES.map((item, index) => (
          <button
            key={item.label}
            type="button"
            tabIndex={-1}
            onClick={() => {
              setUseCase(index);
              setActive(0);
            }}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border pr-3 pl-2.5 text-xs font-medium transition-colors duration-150",
              index === useCase
                ? "border-grayscale-12 bg-grayscale-12 text-grayscale-0"
                : "border-grayscale-5 bg-grayscale-0 text-grayscale-11 hover:border-grayscale-7 hover:text-grayscale-12",
            )}
          >
            <span aria-hidden="true">{item.emoji}</span>
            {item.label}
          </button>
        ))}
      </div>
      <div className="relative z-10 -mb-px flex">
        {tables.map((item, index) => {
          const isActive = index === active;
          return (
            <button
              key={item.name}
              type="button"
              tabIndex={-1}
              onClick={() => setActive(index)}
              className={cn(
                "relative flex cursor-pointer items-end outline-none",
                // Each tab tucks its straight left edge under the slope of
                // the one before it.
                index > 0 && "-ml-7",
                isActive ? "z-20" : "z-10 hover:[&>span]:text-grayscale-12",
              )}
              style={{ zIndex: isActive ? 30 : 20 - index }}
            >
              <span
                className={cn(
                  "flex h-9 items-center gap-2 rounded-tl-lg border-t border-l border-grayscale-5 pr-0.5 pl-3.5 text-sm transition-colors duration-150",
                  isActive
                    ? "bg-grayscale-0 font-medium text-grayscale-12"
                    : "border-b bg-grayscale-2 text-grayscale-10",
                )}
              >
                {item.name}
                <span className="font-mono text-[11px] text-grayscale-9">
                  {item.rows.length}
                </span>
              </span>
              <TabSlope active={isActive} />
            </button>
          );
        })}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden border-t border-l border-grayscale-5 bg-grayscale-0">
        <div
          className="grid border-b border-grayscale-4 font-mono text-[11px] text-grayscale-9"
          style={{ gridTemplateColumns: columns }}
        >
          <span className="border-r border-grayscale-4 px-3 py-2">#</span>
          {table.columns.map((column) => (
            <span
              key={column.label}
              className="truncate border-r border-grayscale-4 px-3 py-2"
            >
              {column.label}
            </span>
          ))}
        </div>
        {table.rows.map((row, index) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: static sample rows
            key={index}
            className="grid border-b border-grayscale-3 text-sm"
            style={{ gridTemplateColumns: columns }}
          >
            <span className="border-r border-grayscale-3 px-3 py-2.5 font-mono text-[11px] text-grayscale-9">
              {index + 1}
            </span>
            {row.map((value, cellIndex) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: static sample cells
                key={cellIndex}
                className="flex min-w-0 items-center border-r border-grayscale-3 px-3 py-2"
              >
                <CellContent
                  value={value}
                  kind={kindOf(table.columns[cellIndex])}
                />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
