// All-spins: get a piece into a slot it can only enter by rotating. A slot is
// "spin-only" when the piece, once there, cannot move left, right, up or
// down: anything that immobile can only have arrived by a rotation (a kick).
// O cannot kick, so it has no spins and is left out.
//
// Puzzles are generated from a fixed seed so card ids stay stable between
// visits. Bump GENERATOR_VERSION when the generator changes; progress is
// stored per version.

import {
  Board, boardSet, Cell, cellsKey, cellsOf, emptyBoard, fits, HEIGHT, Piece, PieceType,
  rotate, Rotation, shift, shiftToWall, spawnPiece, WIDTH, hardDrop,
} from './engine';

export const GENERATOR_VERSION = 1;
export const SPIN_PIECES: PieceType[] = ['T', 'S', 'Z', 'J', 'L', 'I'];

export type SpinMove = 'left' | 'right' | 'dasLeft' | 'dasRight' | 'cw' | 'ccw' | 'flip' | 'soft';

export const SPIN_MOVE_LABELS: Record<SpinMove, string> = {
  left: '←', right: '→', dasLeft: '⇤', dasRight: '⇥', cw: '↻', ccw: '↺', flip: '⟲180', soft: '⤓',
};

export interface SpinPuzzle {
  id: string;
  type: PieceType;
  /** Filled cells of the stack, as y * WIDTH + x. */
  filled: number[];
  target: Piece;
  cells: Cell[];
}

export function boardFrom(filled: readonly number[]): Board {
  const b = emptyBoard();
  for (const i of filled) b[i] = 1;
  return b;
}

/** Can't shift left, right, up or down: only a rotation could have put it here. */
export function isImmobile(b: Board, p: Piece): boolean {
  return !fits(b, { ...p, x: p.x - 1 }) && !fits(b, { ...p, x: p.x + 1 })
    && !fits(b, { ...p, y: p.y - 1 }) && !fits(b, { ...p, y: p.y + 1 });
}

function applyMove(b: Board, p: Piece, m: SpinMove): Piece | null {
  switch (m) {
    case 'left': return shift(b, p, -1);
    case 'right': return shift(b, p, 1);
    case 'dasLeft': { const q = shiftToWall(b, p, -1); return q.x === p.x ? null : q; }
    case 'dasRight': { const q = shiftToWall(b, p, 1); return q.x === p.x ? null : q; }
    case 'cw': return rotate(b, p, 1);
    case 'ccw': return rotate(b, p, -1);
    case 'flip': return rotate(b, p, 2);
    case 'soft': { const q = hardDrop(b, p); return q.y === p.y ? null : q; }
  }
}

/** Fewest presses from spawn to the target cells, ending on a rotation. */
export function solveSpin(puzzle: Pick<SpinPuzzle, 'type' | 'filled' | 'cells'>, allow180: boolean): SpinMove[] | null {
  const b = boardFrom(puzzle.filled);
  const goal = cellsKey(puzzle.cells);
  const moves: SpinMove[] = ['left', 'right', 'dasLeft', 'dasRight', 'soft', 'cw', 'ccw'];
  if (allow180) moves.push('flip');
  const start = spawnPiece(puzzle.type);
  if (!fits(b, start)) return null;
  const key = (p: Piece) => `${p.x},${p.y},${p.rot}`;
  const prev = new Map<string, { from: string; move: SpinMove } | null>([[key(start), null]]);
  let frontier = [start];
  while (frontier.length) {
    const next: Piece[] = [];
    for (const p of frontier) {
      for (const m of moves) {
        const q = applyMove(b, p, m);
        if (!q) continue;
        const k = key(q);
        if (prev.has(k)) continue;
        prev.set(k, { from: key(p), move: m });
        if (cellsKey(cellsOf(q)) === goal) {
          const out: SpinMove[] = [];
          for (let s = prev.get(k); s; s = prev.get(s.from)) out.unshift(s.move);
          return out;
        }
        next.push(q);
      }
    }
    frontier = next;
  }
  return null;
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Try to build one puzzle: fill a few bottom rows around a target placement,
 * then carve random openings until the slot is spin-only and reachable.
 */
function tryGenerate(type: PieceType, rand: () => number): SpinPuzzle | null {
  const rot = Math.floor(rand() * 4) as Rotation;
  const probe: Piece = { type, x: 0, y: 0, rot };
  const rel = cellsOf(probe);
  const minX = Math.min(...rel.map(([x]) => x));
  const maxX = Math.max(...rel.map(([x]) => x));
  const maxY = Math.max(...rel.map(([, y]) => y));
  const minY = Math.min(...rel.map(([, y]) => y));
  const x = -minX + Math.floor(rand() * (WIDTH - (maxX - minX)));
  const depth = Math.floor(rand() * 2); // 0 or 1 rows of stack below the slot
  const y = HEIGHT - 1 - depth - maxY;
  const target: Piece = { type, x, y, rot };
  const cells = cellsOf(target);
  const targetSet = new Set(cells.map(([cx, cy]) => cy * WIDTH + cx));

  const top = y + minY - 1 - Math.floor(rand() * 2); // one or two rows above the slot
  const b = emptyBoard();
  for (let ry = top; ry < HEIGHT; ry++) {
    for (let rx = 0; rx < WIDTH; rx++) if (!targetSet.has(ry * WIDTH + rx)) boardSet(b, rx, ry, 1);
  }
  // Carve: open cells near the slot, top rows first, so there is a way in.
  const near: number[] = [];
  for (let ry = top; ry <= y + maxY; ry++) {
    for (let rx = Math.max(0, x + minX - 3); rx <= Math.min(WIDTH - 1, x + maxX + 3); rx++) {
      const i = ry * WIDTH + rx;
      if (!targetSet.has(i)) near.push(i);
    }
  }
  const carveCount = 2 + Math.floor(rand() * 5);
  for (let n = 0; n < carveCount && near.length; n++) {
    // Bias towards higher rows so openings connect to open air.
    const pick = Math.floor(Math.pow(rand(), 1.6) * near.length);
    b[near.splice(pick, 1)[0]] = 0;
  }
  // Every row keeps at least one gap so nothing looks like it should clear.
  for (let ry = top; ry < HEIGHT; ry++) {
    let gaps = 0;
    for (let rx = 0; rx < WIDTH; rx++) if (!b[ry * WIDTH + rx]) gaps++;
    if (!gaps) {
      const far = x + minX > WIDTH / 2 ? 0 : WIDTH - 1;
      boardSet(b, far, ry, 0);
    }
  }
  if (!fits(b, target) || !isImmobile(b, target)) return null;
  const filled: number[] = [];
  b.forEach((v, i) => { if (v) filled.push(i); });
  const sol = solveSpin({ type, filled, cells }, false);
  if (!sol || sol.length > 8) return null;
  return { id: `${type}:${cellsKey(cells)}|${filled.join(',')}`, type, filled, target, cells };
}

export function generatePuzzles(perPiece: number, seed = 2026): SpinPuzzle[] {
  const out: SpinPuzzle[] = [];
  for (const type of SPIN_PIECES) {
    const rand = rng(seed + type.charCodeAt(0));
    const seen = new Set<string>();
    let attempts = 0;
    while (seen.size < perPiece && attempts < 20000) {
      attempts++;
      const p = tryGenerate(type, rand);
      if (!p) continue;
      const slot = cellsKey(p.cells);
      if (seen.has(slot)) continue; // one puzzle per slot position keeps variety
      seen.add(slot);
      out.push(p);
    }
  }
  return out;
}
