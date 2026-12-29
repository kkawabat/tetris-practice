// Canvas drawing for the replay page: the board (y up, as the engine keeps
// it), hold, next queue and the incoming-garbage meter, plus outlines for
// suggested placements. Same palette as the drills.

import { PIECE_COLORS } from '../render';
import type { Mino } from '../bot/core';
import type { Cells } from './sim';
import { VISIBLE_ROWS } from './sim';

export const C = 24;
const BOARD_X = 5.2 * C;
const W = 10;
const COLORS: Record<string, string> = {
  i: PIECE_COLORS.I, o: PIECE_COLORS.O, t: PIECE_COLORS.T, s: PIECE_COLORS.S,
  z: PIECE_COLORS.Z, j: PIECE_COLORS.J, l: PIECE_COLORS.L, g: '#5a5a5a',
};
export const pieceColor = (m: string) => COLORS[m] ?? '#888';

export interface Outline {
  cells: [number, number][];
  color: string;
  /** Filled faintly as well as outlined. */
  fill?: boolean;
}

export interface Scene {
  cells: Cells;
  falling?: { mino: Mino; cells: [number, number][] } | null;
  shadow?: boolean;
  hold?: Mino | null;
  holdLocked?: boolean;
  next?: Mino[];
  pending?: number;
  outlines?: Outline[];
  /** Big centred text over the board, e.g. a countdown. */
  banner?: string;
  /** Rows to show; must match what the canvas was sized for. */
  rows?: number;
}

export function sizeSceneCanvas(canvas: HTMLCanvasElement, rows = VISIBLE_ROWS): void {
  canvas.width = Math.round(BOARD_X + W * C + 5.2 * C);
  canvas.height = rows * C;
}

const SHAPES: Record<Mino, [number, number][]> = {
  i: [[0, 0], [1, 0], [2, 0], [3, 0]], o: [[0, 0], [1, 0], [0, 1], [1, 1]],
  t: [[1, 0], [0, 1], [1, 1], [2, 1]], s: [[1, 0], [2, 0], [0, 1], [1, 1]],
  z: [[0, 0], [1, 0], [1, 1], [2, 1]], j: [[0, 0], [0, 1], [1, 1], [2, 1]],
  l: [[2, 0], [0, 1], [1, 1], [2, 1]],
};

function drawMini(ctx: CanvasRenderingContext2D, m: Mino, cx: number, cy: number, s: number, dim = false): void {
  const cells = SHAPES[m];
  const w = Math.max(...cells.map((c) => c[0])) + 1;
  const h = Math.max(...cells.map((c) => c[1])) + 1;
  ctx.fillStyle = dim ? '#555' : pieceColor(m);
  for (const [x, y] of cells) ctx.fillRect(cx + (x - w / 2) * s + 1, cy + (y - h / 2) * s + 1, s - 2, s - 2);
}

export function drawScene(ctx: CanvasRenderingContext2D, sc: Scene): void {
  const { width, height } = ctx.canvas;
  const rows = sc.rows ?? VISIBLE_ROWS;
  ctx.fillStyle = '#333';
  ctx.fillRect(0, 0, width, height);
  // Board well.
  const toPx = (x: number, y: number): [number, number] => [BOARD_X + x * C, (rows - 1 - y) * C];
  ctx.fillStyle = '#1e1e1e';
  ctx.fillRect(BOARD_X, 0, W * C, height);
  ctx.fillStyle = '#262626';
  ctx.fillRect(BOARD_X, 0, W * C, (rows - 20) * C);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let x = 1; x < W; x++) { ctx.beginPath(); ctx.moveTo(BOARD_X + x * C, 0); ctx.lineTo(BOARD_X + x * C, height); ctx.stroke(); }
  for (let y = 1; y < rows; y++) { ctx.beginPath(); ctx.moveTo(BOARD_X, y * C); ctx.lineTo(BOARD_X + W * C, y * C); ctx.stroke(); }

  const cell = (x: number, y: number, fill: string, alpha = 1) => {
    if (y < 0 || y >= rows) return;
    const [px, py] = toPx(x, y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(px + 1, py + 1, C - 2, C - 2);
    ctx.globalAlpha = 1;
  };

  for (let y = 0; y < Math.min(rows, sc.cells.length); y++) {
    for (let x = 0; x < W; x++) if (sc.cells[y][x]) cell(x, y, pieceColor(sc.cells[y][x]));
  }

  if (sc.falling) {
    const col = pieceColor(sc.falling.mino);
    if (sc.shadow) {
      let d = 0;
      const free = (x: number, y: number) => y >= 0 && !(sc.cells[y]?.[x]);
      while (sc.falling.cells.every(([x, y]) => free(x, y - d - 1))) d++;
      for (const [x, y] of sc.falling.cells) cell(x, y - d, col, 0.25);
    }
    for (const [x, y] of sc.falling.cells) cell(x, y, col);
  }

  for (const o of sc.outlines ?? []) {
    for (const [x, y] of o.cells) {
      if (y < 0 || y >= rows) continue;
      const [px, py] = toPx(x, y);
      if (o.fill) { ctx.globalAlpha = 0.3; ctx.fillStyle = o.color; ctx.fillRect(px + 1, py + 1, C - 2, C - 2); ctx.globalAlpha = 1; }
      ctx.strokeStyle = o.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 3, py + 3, C - 6, C - 6);
    }
  }
  ctx.lineWidth = 1;

  // Incoming garbage meter, left of the board.
  const pend = Math.min(sc.pending ?? 0, 20);
  ctx.fillStyle = '#1e1e1e';
  ctx.fillRect(BOARD_X - 0.55 * C, 0, 0.45 * C, height);
  if (pend > 0) {
    ctx.fillStyle = '#d9776b';
    ctx.fillRect(BOARD_X - 0.55 * C, height - pend * C, 0.45 * C, pend * C);
  }

  // Hold and next.
  ctx.fillStyle = '#999';
  ctx.font = `${Math.round(C * 0.55)}px monospace`;
  ctx.fillText('HOLD', 0.4 * C, 0.8 * C);
  if (sc.hold) drawMini(ctx, sc.hold, 2.4 * C, 2 * C, C * 0.8, sc.holdLocked);
  const nx = BOARD_X + W * C + 0.5 * C;
  ctx.fillStyle = '#999';
  ctx.fillText('NEXT', nx, 0.8 * C);
  (sc.next ?? []).slice(0, 5).forEach((m, i) => drawMini(ctx, m, nx + 2.1 * C, (2 + i * 2.6) * C, C * 0.8));

  if (sc.banner) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(BOARD_X, height / 2 - 1.6 * C, W * C, 3.2 * C);
    ctx.fillStyle = 'orange';
    ctx.font = `bold ${Math.round(C * 1.2)}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(sc.banner, BOARD_X + (W * C) / 2, height / 2 + 0.45 * C);
    ctx.textAlign = 'start';
  }
}

/** Put a piece on a board copy and clear full rows, keeping colours. */
export function placeOnCells(cells: Cells, mino: Mino, piece: [number, number][]): Cells {
  const rows = cells.map((r) => r.slice());
  while (rows.length < 40) rows.push(new Array(W).fill(''));
  for (const [x, y] of piece) if (y >= 0 && y < rows.length) rows[y][x] = mino;
  const kept = rows.filter((r) => r.some((c) => !c));
  while (kept.length < rows.length) kept.push(new Array(W).fill(''));
  return kept.slice(0, VISIBLE_ROWS);
}

/** Timeline strip: incoming garbage (red, up) and attack sent (blue, down). */
export function drawStrip(
  canvas: HTMLCanvasElement, frames: number,
  incoming: { frame: number; amount: number }[], sent: { frame: number; amount: number }[],
  marks: { frame: number; color: string }[], cursor: number,
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#1e1e1e';
  ctx.fillRect(0, 0, w, h);
  const mid = h / 2;
  const px = (f: number) => (f / Math.max(1, frames)) * w;
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillRect(0, mid, w, 1);
  for (const m of marks) { ctx.fillStyle = m.color; ctx.fillRect(px(m.frame) - 1, 0, 2, 4); }
  for (const g of incoming) {
    const bh = Math.min(mid - 6, g.amount * 3);
    ctx.fillStyle = '#d9776b';
    ctx.fillRect(px(g.frame) - 1.5, mid - bh, 3, bh);
  }
  for (const s of sent) {
    const bh = Math.min(mid - 2, s.amount * 3);
    ctx.fillStyle = '#5fb3b3';
    ctx.fillRect(px(s.frame) - 1.5, mid + 1, 3, bh);
  }
  ctx.fillStyle = 'orange';
  ctx.fillRect(px(cursor) - 1, 0, 2, h);
}
