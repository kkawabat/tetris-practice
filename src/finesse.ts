// Finesse: placing a piece with the fewest key presses. On an empty board every
// final placement is a (piece, landing cells) pair; the solver finds the
// cheapest input sequence that reaches it.

import {
  Board, Cell, cellsKey, cellsOf, emptyBoard, hardDrop, Piece, PieceType, PIECES,
  rotate, Rotation, shift, shiftToWall, spawnPiece, WIDTH,
} from './engine';

/**
 * One key press. Holding a direction until the piece stops (DAS) is a single
 * press, the same as a tap.
 */
export type Move = 'left' | 'right' | 'dasLeft' | 'dasRight' | 'cw' | 'ccw' | 'flip';

export const MOVE_LABELS: Record<Move, string> = {
  left: '←',
  right: '→',
  dasLeft: '⇤',
  dasRight: '⇥',
  cw: '↻',
  ccw: '↺',
  flip: '⟲180',
};

export interface Placement {
  /** Stable id: piece plus the sorted landing cells. */
  id: string;
  type: PieceType;
  /** A resting piece that occupies the target cells (any equivalent one). */
  piece: Piece;
  cells: Cell[];
}

function applyMove(b: Board, p: Piece, m: Move): Piece | null {
  switch (m) {
    case 'left': return shift(b, p, -1);
    case 'right': return shift(b, p, 1);
    case 'dasLeft': { const q = shiftToWall(b, p, -1); return q.x === p.x ? null : q; }
    case 'dasRight': { const q = shiftToWall(b, p, 1); return q.x === p.x ? null : q; }
    case 'cw': return rotate(b, p, 1);
    case 'ccw': return rotate(b, p, -1);
    case 'flip': return rotate(b, p, 2);
  }
}

export function movesFor(allow180: boolean): Move[] {
  const base: Move[] = ['left', 'right', 'dasLeft', 'dasRight', 'cw', 'ccw'];
  return allow180 ? [...base, 'flip'] : base;
}

/** Every distinct landing spot for a piece on an empty board. */
export function placementsFor(type: PieceType): Placement[] {
  const b = emptyBoard();
  const seen = new Map<string, Placement>();
  for (let rot = 0 as Rotation; rot < 4; rot = (rot + 1) as Rotation) {
    for (let x = -3; x < WIDTH; x++) {
      const p: Piece = { type, x, y: 0, rot };
      const landed = hardDrop(b, p);
      const cells = cellsOf(landed);
      if (cells.some(([cx, cy]) => cx < 0 || cx >= WIDTH || cy < 0)) continue;
      const key = cellsKey(cells);
      if (!seen.has(key)) seen.set(key, { id: `${type}:${key}`, type, piece: landed, cells });
    }
  }
  return [...seen.values()];
}

export function allPlacements(): Placement[] {
  return PIECES.flatMap(placementsFor);
}

/**
 * Breadth-first search over (x, y, rotation) from spawn. Each move costs one
 * press; hard drop is free. Returns one shortest sequence, or null.
 */
export function solveFinesse(target: Placement, allow180: boolean, board: Board = emptyBoard()): Move[] | null {
  const goal = cellsKey(target.cells);
  const moves = movesFor(allow180);
  const start = spawnPiece(target.type);
  const key = (p: Piece) => `${p.x},${p.y},${p.rot}`;
  const prev = new Map<string, { from: string; move: Move } | null>([[key(start), null]]);
  let frontier: Piece[] = [start];

  const path = (k: string): Move[] => {
    const out: Move[] = [];
    for (let step = prev.get(k); step; step = prev.get(step.from)) out.unshift(step.move);
    return out;
  };

  while (frontier.length) {
    const next: Piece[] = [];
    for (const p of frontier) {
      if (cellsKey(cellsOf(hardDrop(board, p))) === goal) return path(key(p));
      for (const m of moves) {
        const q = applyMove(board, p, m);
        if (!q) continue;
        const k = key(q);
        if (prev.has(k)) continue;
        prev.set(k, { from: key(p), move: m });
        next.push(q);
      }
    }
    frontier = next;
  }
  return null;
}

/** Shortest press count per placement id, for both move sets. */
export function optimalTable(allow180: boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const pl of allPlacements()) {
    const sol = solveFinesse(pl, allow180);
    if (sol) out.set(pl.id, sol.length);
  }
  return out;
}
