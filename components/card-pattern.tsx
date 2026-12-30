import type { Pattern } from "./card-patterns";

/** Cells across, and down from the top; the rows below hold the label. */
const CELLS = 12;
/** A cell's size in the drawing's own units. */
const CELL = 25;
const WIDTH = CELLS * CELL;
const HEIGHT = 16 * CELL;

function gridLines() {
  let path = "";
  for (let x = CELL; x < WIDTH; x += CELL) path += `M${x} 0V${HEIGHT}`;
  for (let y = CELL; y < HEIGHT; y += CELL) path += `M0 ${y}H${WIDTH}`;
  return path;
}

/**
 * Each cell with a rounded hole cut out, which leaves its four corners. A
 * strong cell's hole is a full circle. Corners of neighbours meet as stars.
 */
function corners(pattern: Pattern) {
  let path = "";
  for (let row = 0; row < CELLS; row++) {
    for (let column = 0; column < CELLS; column++) {
      const strength = Math.min(1, pattern(column, row));
      if (strength <= 0) continue;
      const r = Math.round(strength * CELL * 50) / 100;
      const left = column * CELL;
      const top = row * CELL;
      const right = left + CELL;
      const bottom = top + CELL;
      const arc = `a${r} ${r} 0 0 0`;
      path +=
        `M${left} ${top}h${r}${arc} ${-r} ${r}Z` +
        `M${right} ${top}v${r}${arc} ${-r} ${-r}Z` +
        `M${right} ${bottom}h${-r}${arc} ${r} ${-r}Z` +
        `M${left} ${bottom}v${-r}${arc} ${r} ${r}Z`;
    }
  }
  return path;
}

const GRID = gridLines();

/** A use-case card's picture, in white over the card's colour. */
export function CardPattern({ pattern }: { pattern: Pattern }) {
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      aria-hidden="true"
      className="absolute inset-0 size-full"
    >
      <path
        d={GRID}
        className="fill-none stroke-white/15"
        vectorEffect="non-scaling-stroke"
      />
      <path d={corners(pattern)} className="fill-white/80" />
    </svg>
  );
}
