/**
 * The pictures on the homepage's use-case cards (card-pattern.tsx), on a
 * 12 × 12 grid. Each says how strong the cell at a column and row is, from
 * 0 (empty) to 1.
 */
export type Pattern = (column: number, row: number) => number;

const FAINT = 0.25;

const distance = (x: number, y: number, toX: number, toY: number) =>
  Math.hypot(x - toX, y - toY);

/** Whether a cell is one of these. */
const among = (cells: [number, number][], x: number, y: number) =>
  cells.some(([column, row]) => column === x && row === y);

/** One loose cluster, leaning to the right. */
export const cluster: Pattern = (x, y) => {
  const across = (x - 6) * 0.75 + (y - 5.5) * 0.62;
  const along = (x - 6) * -0.55 + (y - 5.5) * 0.6;
  const strength = 1.25 - Math.hypot(across / 2.6, along / 4.6);
  if (strength > FAINT) return strength;
  const strays: [number, number][] = [
    [9, 1],
    [10, 4],
    [2, 6],
    [1, 9],
    [8, 10],
    [4, 11],
  ];
  return among(strays, x, y) ? FAINT : 0;
};

/** A curve that climbs to the right, filled below. */
export const growth: Pattern = (x, y) => {
  const top = 10.5 - ((x + 1) / 12) ** 1.7 * 9.5;
  if (y >= top) return 0.2 + (x / 11) * 0.9 - (y - top) * 0.05;
  const strays: [number, number][] = [
    [5, 5],
    [7, 2],
    [2, 7],
  ];
  return among(strays, x, y) ? FAINT : 0;
};

/** Three paragraphs, each with a strong first line. */
export const text: Pattern = (x, y) => {
  // Where each row's line ends; 0 is a blank row.
  const end = [0, 10, 11, 7, 0, 11, 9, 10, 5, 0, 8, 0][y];
  if (x < 1 || x >= end) return 0;
  return y === 1 || y === 5 || y === 10 ? 1 : 0.45;
};

/** Rings around a centre. */
export const rings: Pattern = (x, y) => {
  const radius = distance(x, y, 5.5, 5.5);
  if (radius < 1) return 1;
  if (radius > 2.4 && radius < 3.6) return 0.5;
  return radius > 4.7 && radius < 5.75 ? 0.22 : 0;
};

/** Two groups, corner to corner. */
export const pair: Pattern = (x, y) => {
  const nearest = Math.min(distance(x, y, 3, 8), distance(x, y, 8, 3));
  const strength = 1.35 - nearest / 2.9;
  if (strength > 0.3) return strength;
  const strays: [number, number][] = [
    [1, 3],
    [10, 8],
    [5, 11],
    [6, 0],
  ];
  return among(strays, x, y) ? FAINT : 0;
};

/** Indented lines of code. */
export const code: Pattern = (x, y) => {
  const [start, end] = [
    [1, 5],
    [2, 9],
    [3, 7],
    [3, 11],
    [4, 8],
    [3, 6],
    [2, 8],
    [2, 5],
    [1, 3],
    [0, 0],
    [1, 7],
    [2, 10],
  ][y];
  if (x < start || x >= end) return 0;
  return Math.max(FAINT, 1.1 - (x - start) * 0.13);
};

/** A chart of four columns. */
export const columns: Pattern = (x, y) => {
  const top = [8, 5, 6, 1][Math.floor(x / 3)];
  if (x % 3 === 2 || y < top) return 0;
  return Math.max(0.22, 1.05 - (y - top) * 0.11);
};

/** Five nodes and the links between them. */
export const network: Pattern = (x, y) => {
  const nodes: [number, number][] = [
    [2, 2],
    [9, 1],
    [6, 6],
    [2, 10],
    [10, 9],
  ];
  const steps = Math.min(
    ...nodes.map(([column, row]) => Math.abs(column - x) + Math.abs(row - y)),
  );
  if (steps === 0) return 1;
  if (steps === 1) return 0.6;
  const links: [number, number][] = [
    [3, 3],
    [4, 4],
    [5, 5],
    [8, 3],
    [7, 4],
    [7, 5],
    [3, 9],
    [4, 8],
    [5, 7],
    [8, 7],
    [7, 7],
    [9, 8],
  ];
  return among(links, x, y) ? FAINT : 0;
};
