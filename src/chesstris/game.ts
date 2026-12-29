// Chess-tris rules: two players, the same pieces, no clock. Each turn both
// players place one piece; nothing happens until both have committed, then the
// turn resolves for both boards at once. Pure and deterministic: both browsers
// run this over the same moves and must reach the same state.
//
// Pieces move by the TETR.IO rules in bot/core.ts (SRS+, all-mini+, its attack
// table). Grids are y-up rows of mino letters, 'g' for garbage, '' for empty.

import {
  attack, Board, cellsAt, cellsKey, Chain, emptyBoard, Mino, MINOS, place, placements, Rot, Spin, spawnAt, W,
} from '../bot/core';

/** The knobs. Change these to change how a game is won. */
export const RULES = {
  /** Turns after which the game is decided on points; 0 = play until someone tops out. */
  defaultTurnLimit: 100,
  /** Most garbage rows that can enter a board in one turn. */
  garbageCap: 8,
  previews: 5,
};

export type Side = 0 | 1;
export type Grid = string[][];

export interface Move {
  hold: boolean;
  rot: Rot;
  x: number;
  y: number;
  spin: Spin;
}

/** One incoming attack. Its rows share a hole. */
export interface Attack { lines: number; hole: number }

export interface LastMove {
  mino: Mino;
  /** Where the placed piece's surviving cells are now, after clears and garbage. */
  cells: [number, number][];
  lines: number;
  spin: Spin;
  perfect: boolean;
  sent: number;
  garbage: number;
}

export interface Player {
  grid: Grid;
  /** Position in the shared piece sequence of the piece in play. */
  index: number;
  hold: Mino | null;
  chain: Chain;
  incoming: Attack[];
  /** Attacks received so far; picks the hole, so both players face the same ones. */
  attacks: number;
  /** Total attack made, whether it cancelled garbage or went through. */
  sent: number;
  lines: number;
  last: LastMove | null;
}

export type EndReason = 'topout' | 'attack' | 'height' | 'resign';
export interface Result { winner: Side | null; reason: EndReason }

export interface Game {
  seed: number;
  turnLimit: number;
  /** Turns completed. */
  turn: number;
  players: [Player, Player];
  result: Result | null;
}

function random(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The nth piece of a game: shuffled bags of seven, computed from the seed alone. */
export function pieceAt(seed: number, n: number): Mino {
  const rand = random(seed ^ Math.imul(Math.floor(n / 7) + 1, 0x9e3779b1));
  const bag = [...MINOS];
  for (let i = 6; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag[n % 7];
}

function holeAt(seed: number, n: number): number {
  return Math.floor(random(~seed ^ Math.imul(n + 1, 0x85ebca6b))() * W);
}

export function newGame(seed: number, turnLimit: number): Game {
  const player = (): Player => ({
    grid: [], index: 0, hold: null, chain: { b2b: 0, combo: -1 }, incoming: [], attacks: 0, sent: 0, lines: 0, last: null,
  });
  return { seed, turnLimit, turn: 0, players: [player(), player()], result: null };
}

export function toBoard(grid: Grid): Board {
  const b = emptyBoard();
  grid.forEach((row, y) => row.forEach((c, x) => { if (c && y < b.length) b[y] |= 1 << x; }));
  return b;
}

/** The piece placed by a move, and what holding would leave behind. */
export function pieceFor(g: Game, side: Side, hold: boolean): { mino: Mino; hold: Mino | null; index: number } {
  const p = g.players[side];
  const current = pieceAt(g.seed, p.index);
  if (!hold) return { mino: current, hold: p.hold, index: p.index };
  if (p.hold) return { mino: p.hold, hold: current, index: p.index };
  return { mino: pieceAt(g.seed, p.index + 1), hold: current, index: p.index + 1 };
}

export function upcoming(g: Game, index: number, n = RULES.previews): Mino[] {
  return Array.from({ length: n }, (_, i) => pieceAt(g.seed, index + 1 + i));
}

export const pending = (p: Player): number => p.incoming.reduce((s, a) => s + a.lines, 0);

/** Can this side's piece really come to rest there? Guards against a bad message, not a cheat. */
export function isLegal(g: Game, side: Side, m: Move): boolean {
  if (![0, 1, 2, 3].includes(m.rot) || !Number.isInteger(m.x) || !Number.isInteger(m.y)) return false;
  const { mino } = pieceFor(g, side, m.hold);
  const key = cellsKey(cellsAt(mino, m.rot, m.x, m.y));
  return placements(toBoard(g.players[side].grid), mino)
    .some((p) => cellsKey(cellsAt(mino, p.rot, p.x, p.y)) === key);
}

/** Lock one piece: clears and attack, before anything crosses the table. */
function lock(g: Game, side: Side, m: Move): { player: Player; sent: number } {
  const before = g.players[side];
  const { mino, hold, index } = pieceFor(g, side, m.hold);
  const cells = cellsAt(mino, m.rot, m.x, m.y);
  const { lines, perfect } = place(toBoard(before.grid), { mino, rot: m.rot, x: m.x, y: m.y, spin: m.spin });

  const rows = before.grid.map((r) => [...r]);
  for (const [x, y] of cells) {
    while (rows.length <= y) rows.push(new Array(W).fill(''));
    rows[y][x] = mino;
  }
  const full = rows.map((r) => r.every(Boolean));
  const grid = rows.filter((_, y) => !full[y]);
  const survivors = cells
    .filter(([, y]) => !full[y])
    .map(([x, y]) => [x, y - full.slice(0, y).filter(Boolean).length] as [number, number]);

  const a = attack(lines, m.spin, perfect, before.chain);
  return {
    sent: a.sent,
    player: {
      ...before, grid, hold, index: index + 1, chain: a.next, sent: before.sent + a.sent, lines: before.lines + lines,
      last: { mino, cells: survivors, lines, spin: m.spin, perfect, sent: a.sent, garbage: 0 },
    },
  };
}

/** Take up to `amount` lines off the front of a garbage queue. */
function take(queue: Attack[], amount: number): { taken: Attack[]; rest: Attack[] } {
  const taken: Attack[] = [];
  const rest: Attack[] = [];
  for (const a of queue) {
    const n = Math.min(a.lines, amount);
    amount -= n;
    if (n) taken.push({ ...a, lines: n });
    if (a.lines > n) rest.push({ ...a, lines: a.lines - n });
  }
  return { taken, rest };
}

function raise(p: Player, chunks: Attack[]): Player {
  const rows = chunks.flatMap((a) => Array.from({ length: a.lines }, () => (
    Array.from({ length: W }, (_, x) => (x === a.hole ? '' : 'g'))
  )));
  if (!rows.length) return p;
  // Later garbage pushes in underneath what came before it.
  return {
    ...p,
    grid: [...rows.reverse(), ...p.grid],
    last: p.last && {
      ...p.last, garbage: rows.length, cells: p.last.cells.map(([x, y]) => [x, y + rows.length] as [number, number]),
    },
  };
}

/** Topped out: the next piece has nowhere to appear. */
const isDead = (g: Game, p: Player): boolean => !spawnAt(toBoard(p.grid), pieceAt(g.seed, p.index));

export const stackHeight = (p: Player): number => p.grid.reduce((h, r, y) => (r.some(Boolean) ? y + 1 : h), 0);

/** On points: more attack made, then the lower stack. */
function onPoints(players: [Player, Player], reason?: EndReason): Result {
  const [a, b] = players;
  if (a.sent !== b.sent) return { winner: a.sent > b.sent ? 0 : 1, reason: reason ?? 'attack' };
  const ha = stackHeight(a), hb = stackHeight(b);
  return { winner: ha === hb ? null : ha < hb ? 0 : 1, reason: reason ?? 'height' };
}

/**
 * Resolve one turn. Attack first cancels the garbage already coming at its
 * sender, then the two attacks cancel each other, and what is left queues up
 * against the opponent. Queued garbage enters after the NEXT turn, and only if
 * that player clears no line, so there is always one move to answer it.
 */
export function resolveTurn(g: Game, moves: readonly [Move, Move]): Game {
  if (g.result) return g;
  const locked = [lock(g, 0, moves[0]), lock(g, 1, moves[1])];
  const cancelled = locked.map(({ player, sent }) => {
    const blocked = Math.min(sent, pending(player));
    return { queue: take(player.incoming, blocked).rest, out: sent - blocked };
  });
  const clash = Math.min(cancelled[0].out, cancelled[1].out);

  const players = ([0, 1] as const).map((i) => {
    let p = locked[i].player;
    let queue = cancelled[i].queue;
    if (p.last!.lines === 0) {
      const { taken, rest } = take(queue, RULES.garbageCap);
      p = raise(p, taken);
      queue = rest;
    }
    const hit = cancelled[1 - i].out - clash;
    if (hit > 0) {
      queue = [...queue, { lines: hit, hole: holeAt(g.seed, p.attacks) }];
      p = { ...p, attacks: p.attacks + 1 };
    }
    return { ...p, incoming: queue };
  }) as [Player, Player];

  const next: Game = { ...g, turn: g.turn + 1, players, result: null };
  const dead = players.map((p) => isDead(next, p));
  if (dead[0] && dead[1]) next.result = onPoints(players, 'topout');
  else if (dead[0] || dead[1]) next.result = { winner: dead[0] ? 1 : 0, reason: 'topout' };
  else if (next.turnLimit && next.turn >= next.turnLimit) next.result = onPoints(players);
  return next;
}
