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

/** The room there is, and the card in its top-left corner, in pixels. */
export type SheetRoom = {
  width: number;
  height: number;
  cardWidth: number;
  cardHeight: number;
};

/** A table's name and column labels take a row each. */
const HEADINGS = 2;

/** Where each table goes, and the lines that they all share. */
function plan({ tables }: UseCase, room: SheetRoom) {
  // Whole rows beside the card, so the lines meet its bottom edge.
  const rowsBeside = Math.max(4, Math.round(room.cardHeight / 38));
  const rowHeight = room.cardHeight / rowsBeside;
  const most = Math.floor(room.height / rowHeight + 0.01);

  const beside = room.width - room.cardWidth;
  const columns = Math.min(
    tables[0].columns.length,
    Math.max(1, Math.floor(beside / 125)),
  );
  // The first column beside the card holds names, so it is wider.
  const share = beside / (columns + (columns > 1 ? 0.5 : 0));
  const widths = Array.from({ length: columns }, (_, index) =>
    index === 0 && columns > 1 ? share * 1.5 : share,
  );

  const placed = [
    {
      table: tables[0],
      left: room.cardWidth,
      row: 0,
      rows: rowsBeside,
      widths,
    },
  ];
  let row = rowsBeside;
  for (const table of tables.slice(1)) {
    const rows = Math.min(most - row, HEADINGS + table.rows.length);
    if (rows <= HEADINGS) break;
    placed.push({
      table,
      left: 0,
      row,
      rows,
      widths: [room.cardWidth, ...widths],
    });
    row += rows;
  }

  const verticals = [0, room.cardWidth];
  for (const width of widths)
    verticals.push(verticals[verticals.length - 1] + width);
  return { placed, rows: row, rowHeight, verticals };
}

/** After the card has nearly arrived; each line or row a little later. */
const lineDelay = (index: number) => `${260 + Math.min(index, 14) * 22}ms`;
const rowDelay = (index: number) => `${460 + Math.min(index, 14) * 28}ms`;

function PlacedTable({
  table,
  left,
  row,
  rows,
  widths,
  rowHeight,
}: {
  table: SampleTable;
  left: number;
  row: number;
  rows: number;
  widths: number[];
  rowHeight: number;
}) {
  const columns = table.columns.slice(0, widths.length);
  const line = (index: number) => ({
    height: rowHeight,
    animationDelay: rowDelay(row + index),
  });
  return (
    <table
      className="absolute table-fixed border-collapse text-left text-sm"
      style={{
        left,
        top: row * rowHeight,
        width: widths
          .slice(0, columns.length)
          .reduce((total, width) => total + width, 0),
      }}
    >
      <caption
        className="animate-cell-in px-3 text-left font-medium"
        style={{ ...line(0), lineHeight: `${rowHeight}px` }}
      >
        {table.name}
        <span className="ml-2 font-mono text-[11px] font-normal text-grayscale-9">
          {table.rows.length}
        </span>
      </caption>
      <colgroup>
        {columns.map((column, index) => (
          <col key={column.label} style={{ width: widths[index] }} />
        ))}
      </colgroup>
      <thead>
        <tr className="animate-cell-in" style={line(1)}>
          {columns.map((column) => (
            <th
              key={column.label}
              scope="col"
              className="truncate px-3 py-0 font-mono text-[11px] font-normal text-grayscale-9"
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.slice(0, rows - HEADINGS).map((values, index) => (
          <tr
            // biome-ignore lint/suspicious/noArrayIndexKey: static sample rows
            key={index}
            className="animate-cell-in"
            style={line(HEADINGS + index)}
          >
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
  );
}

/**
 * A use case's sample tables on one sheet, around the card in its top-left
 * corner: the first table to the card's right, the others below. The lines
 * are drawn out from the corner, then the rows appear.
 */
export function UseCaseSheet({
  useCase,
  room,
}: {
  useCase: UseCase;
  room: SheetRoom;
}) {
  const { placed, rows, rowHeight, verticals } = plan(useCase, room);
  return (
    <div className="relative" style={{ height: rows * rowHeight + 1 }}>
      {Array.from({ length: rows + 1 }, (_, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity
          key={index}
          aria-hidden="true"
          className="absolute left-0 h-px w-full origin-left animate-draw-x bg-grayscale-4"
          style={{ top: index * rowHeight, animationDelay: lineDelay(index) }}
        />
      ))}
      {verticals.map((x, index) => (
        <span
          key={x}
          aria-hidden="true"
          className="absolute top-0 h-full w-px origin-top animate-draw-y bg-grayscale-4"
          style={{
            left: Math.min(x, room.width - 1),
            animationDelay: lineDelay(index * 2),
          }}
        />
      ))}
      {placed.map((place) => (
        <PlacedTable key={place.table.name} rowHeight={rowHeight} {...place} />
      ))}
    </div>
  );
}
