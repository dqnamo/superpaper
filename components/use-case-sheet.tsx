import { Tabs } from "@base-ui/react/tabs";
import { PikaIcon } from "@pikaicons/react";
import { useState } from "react";
import { cn } from "@/helpers/classname-helper";
import {
  type ColumnKind,
  type SampleTable,
  STATUS_TONES,
  type UseCase,
} from "./landing-samples";

const TONES = {
  blue: "bg-accent-3 text-accent-11",
  green: "bg-green-3 text-green-11",
  red: "bg-red-3 text-red-11",
  gray: "bg-grayscale-3 text-grayscale-11",
} as const;

function CellContent({ value, kind }: { value: string; kind: ColumnKind }) {
  switch (kind) {
    case "text":
      return <span className="truncate text-grayscale-12">{value}</span>;
    case "tags":
      return value.split(", ").map((tag) => (
        <span
          key={tag}
          className="shrink-0 rounded-md bg-grayscale-3 px-1.5 py-px text-xs text-grayscale-11"
        >
          {tag}
        </span>
      ));
    case "status":
      return (
        <span
          className={cn(
            "truncate rounded-full px-2 py-px text-xs font-medium",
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

/** The room there is, and the card over its top-left corner, in pixels. */
export type SheetRoom = {
  width: number;
  height: number;
  cardWidth: number;
  cardHeight: number;
};

const ROW = 36;
/** Where the table starts, down from the card's top: its tabs go above. */
const TOP = 60;
/** Space between the card and what sits beside it. */
const GAP = 16;
/** The table's corner radius. */
const RADIUS = 12;

/** The table's place under the card, the same for every tab. */
function placeTable({ tables }: UseCase, room: SheetRoom) {
  const left = Math.round(room.cardWidth * 0.4);
  // The first column runs under the card, so it only holds record ids.
  const ids = room.cardWidth + GAP - left;
  const longest = Math.max(...tables.map((table) => table.rows.length));
  const rows = Math.min(
    Math.floor((room.height - TOP) / ROW),
    // At least a few rows show below the card.
    Math.max(longest + 1, Math.ceil((room.cardHeight - TOP) / ROW) + 3),
  );
  return { left, ids, rows, width: room.width - left };
}

/** As many columns as fit beside the card; with room, the first is wider. */
function fitColumns(table: SampleTable, space: number) {
  const tight = space < 300;
  const least = tight ? 90 : 125;
  const count = Math.min(
    table.columns.length,
    Math.max(1, Math.floor(space / least)),
  );
  const first = tight || count === 1 ? 1 : 1.5;
  const share = space / (count - 1 + first);
  return table.columns.slice(0, count).map((column, index) => ({
    ...column,
    width: index === 0 ? share * first : share,
  }));
}

/** A made-up record id, like 7f3a9c2e: always the same for the same row. */
function recordId(table: SampleTable, row: string[]) {
  let hash = 0x811c9dc5;
  for (const letter of [table.name, ...row].join())
    hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** The first drawing waits for the card to arrive; later tabs don't. */
const lineDelay = (index: number, wait: boolean) =>
  `${(wait ? 260 : 0) + Math.min(index, 14) * 22}ms`;
const rowDelay = (index: number, wait: boolean) =>
  `${(wait ? 460 : 40) + Math.min(index, 14) * (wait ? 28 : 14)}ms`;

/**
 * The right side of a folder tab: the top edge rounds off into a slope,
 * which curves out again into the bottom edge.
 */
function TabSlope({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 48 36" aria-hidden="true" className="h-9 w-12 shrink-0">
      <path
        d="M0 0 H2 Q7 0 10.54 3.54 L39.46 32.46 Q43 36 48 36 H0 Z"
        className={active ? "fill-white" : "fill-grayscale-1"}
      />
      <path
        d="M0 0.5 H2 Q6.8 0.5 10.2 3.9 L39.1 32.8 Q42.8 35.5 48 35.5"
        fill="none"
        className="stroke-grayscale-4"
      />
      {!active && (
        <path d="M0 35.5 H48" fill="none" className="stroke-grayscale-4" />
      )}
    </svg>
  );
}

function SheetTabs({
  useCase,
  active,
  left,
}: {
  useCase: UseCase;
  active: string;
  left: number;
}) {
  return (
    <Tabs.List
      aria-label="Tables"
      className="absolute flex animate-cell-in overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
      // The open tab covers the table's top line, so the two join up. The tabs
      // end where that line does, before the rounded corner.
      style={{
        left,
        right: RADIUS,
        top: TOP - ROW + 1,
        animationDelay: rowDelay(0, true),
      }}
    >
      {useCase.tables.map((table, index) => {
        const isActive = table.name === active;
        return (
          <Tabs.Tab
            key={table.name}
            value={table.name}
            className={cn(
              "group/tab relative flex shrink-0 cursor-pointer outline-none",
              // Each tab tucks its left edge under the slope before it.
              index > 0 && "-ml-7",
            )}
            style={{ zIndex: isActive ? 30 : 20 - index }}
          >
            <span
              className={cn(
                "flex h-9 items-center gap-2 rounded-tl-lg border-t border-l pr-0.5 pl-3.5 text-sm transition-colors duration-150 ease-[ease] group-focus-visible/tab:underline",
                isActive
                  ? "bg-white font-medium text-grayscale-12"
                  : "border-b bg-grayscale-1 text-grayscale-10 group-hover/tab:text-grayscale-12",
              )}
            >
              <PikaIcon
                icon={table.icon}
                size={14}
                className={cn("shrink-0", useCase.iconColor)}
              />
              {table.name}
              <span className="font-mono text-[11px] font-normal text-grayscale-9">
                {table.rows.length}
              </span>
            </span>
            <TabSlope active={isActive} />
          </Tabs.Tab>
        );
      })}
    </Tabs.List>
  );
}

function SheetTable({
  table,
  ids,
  rows,
  width,
  wait,
}: {
  table: SampleTable;
  ids: number;
  rows: number;
  width: number;
  wait: boolean;
}) {
  const columns = fitColumns(table, width - ids);
  // Where each column but the first starts.
  const edges = [ids];
  for (const column of columns.slice(0, -1))
    edges.push(edges[edges.length - 1] + column.width);
  const row = (index: number) => ({
    height: ROW,
    animationDelay: rowDelay(index, wait),
  });
  return (
    <>
      {edges.map((x, index) => (
        <span
          key={x}
          aria-hidden="true"
          className="absolute top-0 h-full w-px origin-top animate-draw-y bg-grayscale-4"
          style={{ left: x, animationDelay: lineDelay(index * 2 + 2, wait) }}
        />
      ))}
      <table className="absolute top-0 left-0 w-full table-fixed border-collapse text-left text-sm">
        <caption className="sr-only">{table.name}</caption>
        <colgroup>
          <col style={{ width: ids }} />
          {columns.map((column) => (
            <col key={column.label} style={{ width: column.width }} />
          ))}
        </colgroup>
        <thead>
          <tr
            className="animate-cell-in font-mono text-[11px] text-grayscale-9"
            style={row(0)}
          >
            <th scope="col" className="px-3 py-0 font-normal">
              id
            </th>
            {columns.map((column) => (
              <th
                key={column.label}
                scope="col"
                className="truncate px-3 py-0 font-normal"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.slice(0, rows - 1).map((values, index) => (
            <tr
              // biome-ignore lint/suspicious/noArrayIndexKey: static sample rows
              key={index}
              className="animate-cell-in"
              style={row(index + 1)}
            >
              <td className="px-3 py-0 font-mono text-[11px] text-grayscale-9">
                {recordId(table, values)}
              </td>
              {columns.map((column, at) => (
                <td key={column.label} className="px-3 py-0">
                  <div className="flex gap-1 overflow-hidden whitespace-nowrap">
                    <CellContent
                      value={values[at] ?? ""}
                      kind={column.kind ?? "text"}
                    />
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * The table's rounded outline, drawn from its top-left corner both ways round
 * to the bottom-right one.
 */
function SheetOutline({ width, height }: { width: number; height: number }) {
  // Half a pixel in, so the 1px lines are sharp.
  const right = width - 0.5;
  const bottom = height - 0.5;
  const arc = `A${RADIUS} ${RADIUS} 0 0`;
  const start = `M0.5 ${RADIUS + 0.5}`;
  const end = `${right} ${bottom - RADIUS}`;
  return (
    <svg
      width={width}
      height={height}
      aria-hidden="true"
      className="absolute inset-0 fill-none stroke-grayscale-4"
    >
      {[
        `${start} ${arc} 1 ${RADIUS + 0.5} 0.5 H${right - RADIUS} ${arc} 1 ${right} ${RADIUS + 0.5} V${bottom - RADIUS}`,
        `${start} V${bottom - RADIUS} ${arc} 0 ${RADIUS + 0.5} ${bottom} H${right - RADIUS} ${arc} 0 ${end}`,
      ].map((path) => (
        <path
          key={path}
          d={path}
          pathLength={1}
          strokeDasharray={1}
          className="animate-draw-path"
          style={{ animationDelay: lineDelay(0, true) }}
        />
      ))}
    </svg>
  );
}

/**
 * A use case's sample tables, one per tab, on a sheet whose top-left corner
 * lies under the card. Its lines are drawn out from there, then its rows
 * appear.
 */
export function UseCaseSheet({
  useCase,
  room,
}: {
  useCase: UseCase;
  room: SheetRoom;
}) {
  const [active, setActive] = useState(useCase.tables[0].name);
  const [switched, setSwitched] = useState(false);
  const { left, ids, rows, width } = placeTable(useCase, room);
  const height = rows * ROW + 1;
  return (
    <Tabs.Root
      value={active}
      onValueChange={(value: string) => {
        setActive(value);
        setSwitched(true);
      }}
    >
      <SheetTabs
        useCase={useCase}
        active={active}
        left={room.cardWidth + GAP}
      />
      <div className="absolute" style={{ left, top: TOP, width, height }}>
        <SheetOutline width={width} height={height} />
        {Array.from({ length: rows - 1 }, (_, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity
            key={index}
            aria-hidden="true"
            className="absolute left-0 h-px w-full origin-left animate-draw-x bg-grayscale-4"
            style={{
              top: (index + 1) * ROW,
              animationDelay: lineDelay(index + 1, true),
            }}
          />
        ))}
        {useCase.tables.map((table) => (
          <Tabs.Panel key={table.name} value={table.name} tabIndex={-1}>
            <SheetTable
              table={table}
              ids={ids}
              rows={rows}
              width={width}
              wait={!switched}
            />
          </Tabs.Panel>
        ))}
      </div>
    </Tabs.Root>
  );
}
