// Canvas drawing shared by the drills. Our own palette, toned to sit on the
// site's dark grey.

import { Board, Cell, HEIGHT, HIDDEN, PieceType, WIDTH } from './engine';

export const PIECE_COLORS: Record<PieceType, string> = {
  I: '#5fb3b3', O: '#e0c070', T: '#b07cc6', S: '#8fbf6a', Z: '#d9776b', J: '#6f8fd6', L: '#e39a5a',
};
export const STACK_COLOR = '#6b6b6b';
export const MISS_COLOR = '#c0504d';
export const CELL = 26;

export interface Frame {
  board?: Board;
  target?: readonly Cell[];
  ghost?: readonly Cell[];
  piece?: readonly Cell[];
  color: string;
  /** After locking: where the piece landed, and whether that was right. */
  landed?: { cells: readonly Cell[]; ok: boolean };
}

export function sizeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = WIDTH * CELL;
  canvas.height = HEIGHT * CELL;
}

export function drawFrame(ctx: CanvasRenderingContext2D, f: Frame): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#1e1e1e';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#262626';
  ctx.fillRect(0, 0, width, HIDDEN * CELL);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let x = 1; x < WIDTH; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, 0); ctx.lineTo(x * CELL, height); ctx.stroke(); }
  for (let y = 1; y < HEIGHT; y++) { ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(width, y * CELL); ctx.stroke(); }

  const cell = (x: number, y: number, fill: string, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    ctx.globalAlpha = 1;
  };

  if (f.board) {
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (f.board[y * WIDTH + x]) cell(x, y, STACK_COLOR);
  }
  if (f.target) {
    ctx.strokeStyle = 'orange';
    ctx.lineWidth = 2;
    for (const [x, y] of f.target) ctx.strokeRect(x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6);
    ctx.lineWidth = 1;
  }
  if (f.landed) {
    for (const [x, y] of f.landed.cells) cell(x, y, f.landed.ok ? f.color : MISS_COLOR);
    return;
  }
  if (f.ghost) for (const [x, y] of f.ghost) cell(x, y, f.color, 0.25);
  if (f.piece) for (const [x, y] of f.piece) cell(x, y, f.color);
}
