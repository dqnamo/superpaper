/**
 * The homepage cards' motif: a square of cells, each crossed by a diagonal
 * bar. Only the bars' weight changes, so every card's picture is one
 * function of where a cell is.
 */

/** How heavy a cell's bar is, from 0 (none) to 1 (fills the cell). */
export type Weight = (column: number, row: number) => number;

/** Cells to a side. */
const CELLS = 10;
/** A cell's size in the drawing's own units. */
const CELL = 30;
const SIZE = CELLS * CELL;

function draw(weight: Weight) {
  let path = "";
  for (let row = 0; row < CELLS; row++) {
    for (let column = 0; column < CELLS; column++) {
      const heavy = Math.min(1, Math.max(0, weight(column, row)));
      const half = Math.round(heavy * CELL * 5) / 10;
      if (half < 0.4) continue;
      // From the bottom-left corner to the top-right, cut square to the cell.
      const x = column * CELL;
      const y = row * CELL;
      const long = CELL - half;
      path += `M${x} ${y + CELL}v${-half}L${x + long} ${y}h${half}v${half}L${x + half} ${y + CELL}Z`;
    }
  }
  return path;
}

/** Drawn across the top of its card, in white over the card's colour. */
export function CardPattern({ weight }: { weight: Weight }) {
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      aria-hidden="true"
      className="absolute inset-x-0 top-0 w-full"
    >
      <path d={draw(weight)} className="fill-white/40" />
    </svg>
  );
}
