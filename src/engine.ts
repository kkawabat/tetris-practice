// Core rules for the Tetris practice tools: pieces, the board, collision and
// rotation. Pure functions with no DOM, so the solver, the scheduler and the
// tests can all use them.
//
// Coordinates: x grows right, y grows DOWN. The board is WIDTH x HEIGHT with
// the top HIDDEN rows above the visible field, where pieces spawn.
//
// Rotation follows the widely used "SRS" convention (true rotation inside a
// bounding box, five kick tests per turn) so that finesse learned here carries
// over to other modern block-stacking games. The 180° kicks are our own small
// table, since games disagree on them.

export const WIDTH = 10;
export const HEIGHT = 22;
export const HIDDEN = 2;

export type PieceType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export const PIECES: PieceType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

/** 0 = spawn, 1 = right (CW once), 2 = upside down, 3 = left. */
export type Rotation = 0 | 1 | 2 | 3;

export type Cell = readonly [number, number];

interface PieceDef {
  size: number;
  /** Cells of the spawn state inside a size x size box. */
  spawn: Cell[];
}

const DEFS: Record<PieceType, PieceDef> = {
  I: { size: 4, spawn: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { size: 2, spawn: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { size: 3, spawn: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { size: 3, spawn: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { size: 3, spawn: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { size: 3, spawn: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { size: 3, spawn: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

function rotateCW(cells: Cell[], size: number): Cell[] {
  return cells.map(([x, y]) => [size - 1 - y, x] as const);
}

/** SHAPES[type][rotation] = cells in box coordinates. */
export const SHAPES: Record<PieceType, Cell[][]> = (() => {
  const out = {} as Record<PieceType, Cell[][]>;
  for (const t of PIECES) {
    const { size, spawn } = DEFS[t];
    const states = [spawn];
    for (let r = 1; r < 4; r++) states.push(rotateCW(states[r - 1], size));
    out[t] = states;
  }
  return out;
})();

// Kick tables, written as in most references with y pointing UP; flipped to
// y-down when used. Key is `${from}${to}`.
const JLSTZ_KICKS: Record<string, Cell[]> = {
  '01': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '10': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '12': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '21': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '23': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '32': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '30': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '03': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const I_KICKS: Record<string, Cell[]> = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '10': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '21': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '32': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '03': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};
const HALF_TURN_KICKS: Cell[] = [[0, 0], [0, 1], [1, 0], [-1, 0], [0, -1]];

export function kicks(type: PieceType, from: Rotation, to: Rotation): Cell[] {
  if (type === 'O') return [[0, 0]];
  if ((from + 2) % 4 === to) return HALF_TURN_KICKS;
  const table = type === 'I' ? I_KICKS : JLSTZ_KICKS;
  return table[`${from}${to}`];
}

/** A piece in play: its box's top-left corner on the board, plus rotation. */
export interface Piece {
  type: PieceType;
  x: number;
  y: number;
  rot: Rotation;
}

export function spawnPiece(type: PieceType): Piece {
  // Centred, left-biased for odd widths; the box top sits so the piece's
  // lowest spawn row is the last hidden row.
  const x = type === 'O' ? 4 : 3;
  return { type, x, y: 0, rot: 0 };
}

export function cellsOf(p: Piece): Cell[] {
  return SHAPES[p.type][p.rot].map(([cx, cy]) => [p.x + cx, p.y + cy] as const);
}

/** Board cells: 0 empty, otherwise any non-zero marker. Row-major, y down. */
export type Board = Uint8Array;

export function emptyBoard(): Board {
  return new Uint8Array(WIDTH * HEIGHT);
}

export function boardGet(b: Board, x: number, y: number): number {
  return b[y * WIDTH + x];
}

export function boardSet(b: Board, x: number, y: number, v: number): void {
  b[y * WIDTH + x] = v;
}

export function fits(b: Board, p: Piece): boolean {
  for (const [x, y] of cellsOf(p)) {
    if (x < 0 || x >= WIDTH || y >= HEIGHT) return false;
    if (y >= 0 && boardGet(b, x, y)) return false;
  }
  return true;
}

export function shift(b: Board, p: Piece, dx: number): Piece | null {
  const q = { ...p, x: p.x + dx };
  return fits(b, q) ? q : null;
}

/** Slide as far as possible in one direction (DAS to the wall). */
export function shiftToWall(b: Board, p: Piece, dir: -1 | 1): Piece {
  let cur = p;
  for (;;) {
    const next = shift(b, cur, dir);
    if (!next) return cur;
    cur = next;
  }
}

/** Rotate by +1 (CW), -1 (CCW) or 2 (180). Returns null if every kick fails. */
export function rotate(b: Board, p: Piece, turn: 1 | -1 | 2): Piece | null {
  const to = (((p.rot + turn) % 4) + 4) % 4 as Rotation;
  for (const [kx, ky] of kicks(p.type, p.rot, to)) {
    const q: Piece = { type: p.type, x: p.x + kx, y: p.y - ky, rot: to };
    if (fits(b, q)) return q;
  }
  return null;
}

export function dropDistance(b: Board, p: Piece): number {
  let d = 0;
  while (fits(b, { ...p, y: p.y + d + 1 })) d++;
  return d;
}

export function hardDrop(b: Board, p: Piece): Piece {
  return { ...p, y: p.y + dropDistance(b, p) };
}

/** Stable key for a set of cells, independent of rotation or box offset. */
export function cellsKey(cells: readonly Cell[]): string {
  return cells
    .map(([x, y]) => y * WIDTH + x)
    .sort((a, b) => a - b)
    .join(',');
}
