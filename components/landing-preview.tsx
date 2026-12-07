import { useState } from "react";
import { cn } from "@/helpers/classname-helper";

/**
 * A glimpse of a workspace on the landing page: sample tables behind
 * angled folder tabs, running off the panel's right and bottom edges.
 * Decorative and static, apart from switching tabs.
 */

type Cell =
  | string
  | { tags: string[] }
  | { status: "To do" | "In progress" | "Done" }
  | { muted: string };

type Table = {
  name: string;
  columns: { label: string; width: string }[];
  rows: Cell[][];
};

const TABLES: Table[] = [
  {
    name: "Notes",
    columns: [
      { label: "title", width: "minmax(240px,2.2fr)" },
      { label: "tags", width: "minmax(180px,1.4fr)" },
      { label: "tasks", width: "minmax(90px,0.6fr)" },
      { label: "updatedAt", width: "minmax(130px,1fr)" },
    ],
    rows: [
      [
        "Quarterly planning",
        { tags: ["planning", "work"] },
        { muted: "3" },
        { muted: "Today" },
      ],
      [
        "Ideas for the landing page",
        { tags: ["design"] },
        { muted: "2" },
        { muted: "Today" },
      ],
      [
        "Call notes with Sam",
        { tags: ["people", "work"] },
        { muted: "1" },
        { muted: "Yesterday" },
      ],
      [
        "Trip to Lisbon",
        { tags: ["travel"] },
        { muted: "4" },
        { muted: "Dec 5" },
      ],
      ["Reading list", { tags: ["books"] }, { muted: "0" }, { muted: "Dec 4" }],
      ["Weekly review", { tags: ["work"] }, { muted: "2" }, { muted: "Dec 1" }],
      [
        "Recipes to try",
        { tags: ["home"] },
        { muted: "0" },
        { muted: "Nov 29" },
      ],
      [
        "Thinking in Systems",
        { tags: ["books"] },
        { muted: "0" },
        { muted: "Nov 26" },
      ],
      ["Garden plan", { tags: ["home"] }, { muted: "1" }, { muted: "Nov 22" }],
      ["Gift ideas", { tags: ["people"] }, { muted: "0" }, { muted: "Nov 20" }],
      ["Hiring plan", { tags: ["work"] }, { muted: "5" }, { muted: "Nov 18" }],
      [
        "Podcast notes",
        { tags: ["books"] },
        { muted: "0" },
        { muted: "Nov 15" },
      ],
    ],
  },
  {
    name: "Tasks",
    columns: [
      { label: "title", width: "minmax(220px,2fr)" },
      { label: "status", width: "minmax(130px,1fr)" },
      { label: "dueAt", width: "minmax(110px,0.9fr)" },
      { label: "note", width: "minmax(200px,1.6fr)" },
    ],
    rows: [
      [
        "Draft Q1 roadmap",
        { status: "In progress" },
        { muted: "Dec 9" },
        { muted: "Quarterly planning" },
      ],
      [
        "Book flights",
        { status: "To do" },
        { muted: "Dec 12" },
        { muted: "Trip to Lisbon" },
      ],
      [
        "Pick the landing font",
        { status: "Done" },
        { muted: "Dec 6" },
        { muted: "Ideas for the landing page" },
      ],
      [
        "Send Sam the deck",
        { status: "Done" },
        { muted: "Dec 5" },
        { muted: "Call notes with Sam" },
      ],
      [
        "Renew passport",
        { status: "To do" },
        { muted: "Jan 3" },
        { muted: "Trip to Lisbon" },
      ],
      [
        "Write job post",
        { status: "In progress" },
        { muted: "Dec 10" },
        { muted: "Hiring plan" },
      ],
      [
        "Order seeds",
        { status: "To do" },
        { muted: "Feb 1" },
        { muted: "Garden plan" },
      ],
      [
        "Close the books",
        { status: "To do" },
        { muted: "Dec 31" },
        { muted: "Weekly review" },
      ],
      [
        "Wrap gifts",
        { status: "To do" },
        { muted: "Dec 20" },
        { muted: "Gift ideas" },
      ],
      [
        "Plan offsite",
        { status: "In progress" },
        { muted: "Jan 15" },
        { muted: "Quarterly planning" },
      ],
      [
        "Find a hotel",
        { status: "To do" },
        { muted: "Dec 14" },
        { muted: "Trip to Lisbon" },
      ],
      [
        "Update the README",
        { status: "Done" },
        { muted: "Dec 3" },
        { muted: "Weekly review" },
      ],
    ],
  },
  {
    name: "Tags",
    columns: [
      { label: "name", width: "minmax(200px,1.6fr)" },
      { label: "notes", width: "minmax(100px,0.8fr)" },
      { label: "tasks", width: "minmax(100px,0.8fr)" },
      { label: "createdAt", width: "minmax(140px,1fr)" },
    ],
    rows: [
      [{ tags: ["work"] }, { muted: "4" }, { muted: "6" }, { muted: "Oct 2" }],
      [
        { tags: ["planning"] },
        { muted: "1" },
        { muted: "2" },
        { muted: "Oct 2" },
      ],
      [{ tags: ["books"] }, { muted: "3" }, { muted: "0" }, { muted: "Oct 9" }],
      [
        { tags: ["design"] },
        { muted: "1" },
        { muted: "1" },
        { muted: "Oct 14" },
      ],
      [
        { tags: ["people"] },
        { muted: "2" },
        { muted: "1" },
        { muted: "Oct 21" },
      ],
      [{ tags: ["home"] }, { muted: "2" }, { muted: "1" }, { muted: "Nov 3" }],
      [
        { tags: ["travel"] },
        { muted: "1" },
        { muted: "3" },
        { muted: "Nov 11" },
      ],
    ],
  },
];

const STATUS_STYLES = {
  "To do": "bg-grayscale-3 text-grayscale-11",
  "In progress": "bg-accent-3 text-accent-11",
  Done: "bg-green-3 text-green-11",
} as const;

function CellContent({ cell }: { cell: Cell }) {
  if (typeof cell === "string") {
    return <span className="truncate text-grayscale-12">{cell}</span>;
  }
  if ("tags" in cell) {
    return (
      <span className="flex gap-1">
        {cell.tags.map((tag) => (
          <span
            key={tag}
            className="rounded-md border border-grayscale-4 bg-grayscale-2 px-1.5 py-px text-xs text-grayscale-11"
          >
            {tag}
          </span>
        ))}
      </span>
    );
  }
  if ("status" in cell) {
    return (
      <span
        className={cn(
          "rounded-full px-2 py-px text-xs font-medium",
          STATUS_STYLES[cell.status],
        )}
      >
        {cell.status}
      </span>
    );
  }
  return <span className="truncate text-grayscale-10">{cell.muted}</span>;
}

/**
 * The right side of a folder tab: the top edge rounds off into a 45° slope
 * down to the bottom. Fill, then the border along the top and slope (and,
 * for tabs behind, along the bottom).
 */
function TabSlope({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 43 36"
      aria-hidden="true"
      className="h-9 w-[43px] shrink-0"
    >
      <path
        d="M0 0 H2 Q7 0 10.54 3.54 L43 36 H0 Z"
        className={active ? "fill-grayscale-0" : "fill-grayscale-2"}
      />
      <path
        d="M0 0.5 H2 Q6.8 0.5 10.2 3.9 L42.3 36"
        fill="none"
        className="stroke-grayscale-5"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
      {!active && (
        <path
          d="M0 35.5 H43"
          className="stroke-grayscale-5"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function LandingPreview({ className }: { className?: string }) {
  const [active, setActive] = useState(0);
  const table = TABLES[active];
  const columns = `48px ${table.columns.map((column) => column.width).join(" ")}`;
  return (
    <div className={cn("flex min-h-0 flex-col", className)} aria-hidden="true">
      <div className="relative z-10 -mb-px flex">
        {TABLES.map((item, index) => {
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
                index > 0 && "-ml-6",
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
            {row.map((cell, cellIndex) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: static sample cells
                key={cellIndex}
                className="flex min-w-0 items-center border-r border-grayscale-3 px-3 py-2"
              >
                <CellContent cell={cell} />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
