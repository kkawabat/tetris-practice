// Reads TETR.IO replays (.ttrm versus, .ttr solo) and re-simulates them with
// the open-source Triangle.js engine, which reproduces TETR.IO's rules
// frame for frame. Replays only store key presses and incoming garbage, so
// every board has to be rebuilt this way.

import { Engine } from '@haelp/teto/engine';
import type { Board as Grid, Chain, Mino } from '../bot/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface PlayerRound {
  username: string;
  /** The game's options as the end of the round reports them (complete set). */
  options: Json;
  events: Json[];
  frames: number;
  alive: boolean;
  gameid: number;
  opponentIds: number[];
  stats?: Json;
}

export interface ReplayInfo {
  title: string;
  /** rounds[i][j] = player j's view of round i. */
  rounds: PlayerRound[][];
}

function playerRound(p: Json, round: Json[]): PlayerRound {
  const events: Json[] = p.replay.events;
  const end = events.find((e) => e.type === 'end');
  const options = { ...(p.replay.options ?? {}), ...(end?.data?.options ?? {}) };
  return {
    username: p.username ?? options.username ?? 'player',
    options,
    events,
    frames: p.replay.frames,
    alive: p.alive ?? end?.data?.successful ?? true,
    gameid: options.gameid ?? 0,
    opponentIds: round.filter((q) => q !== p).map((q) => q.replay?.options?.gameid).filter((x) => x != null),
    stats: end?.data?.stats,
  };
}

export function parseReplay(json: Json): ReplayInfo {
  const r = json?.replay;
  if (r?.rounds) {
    const users = (json.users ?? []).map((u: Json) => u.username).join(' vs ');
    return {
      title: `${json.gamemode ?? 'versus'}${users ? ` · ${users}` : ''}`,
      rounds: r.rounds.map((round: Json[]) => round.map((p) => playerRound(p, round))),
    };
  }
  if (r?.events) {
    const name = json.users?.[0]?.username ?? r.options?.username ?? 'player';
    return {
      title: `${json.gamemode ?? 'solo'} · ${name}`,
      rounds: [[playerRound({ username: name, replay: r, alive: true }, [])]],
    };
  }
  throw new Error('Not a TETR.IO replay this page understands (expected a .ttrm or .ttr file).');
}

export interface Handling {
  arr: number; das: number; dcd: number; sdf: number;
  safelock: boolean; cancel: boolean; may20g: boolean; irs: string; ihs: string;
}

export function makeEngine(pr: PlayerRound, handling?: Handling): Engine {
  const o = pr.options;
  return new Engine({
    multiplayer: { opponents: pr.opponentIds, passthrough: o.passthrough } as any,
    board: { width: o.boardwidth ?? 10, height: o.boardheight ?? 20, buffer: 20 },
    kickTable: (o.kickset ?? 'SRS+') as any,
    options: {
      comboTable: o.combotable ?? 'multiplier', garbageBlocking: o.garbageblocking ?? 'combo blocking',
      clutch: o.clutch ?? true, garbageTargetBonus: o.garbagetargetbonus ?? 'none',
      spinBonuses: o.spinbonuses ?? 'T-spins', stock: o.stock ?? 0,
    } as any,
    queue: { minLength: 31, seed: o.seed, type: o.bagtype ?? '7-bag' },
    garbage: {
      cap: {
        absolute: o.garbageabsolutecap ?? 0, increase: o.garbagecapincrease ?? 0, max: o.garbagecapmax ?? 40,
        value: o.garbagecap ?? 8, marginTime: o.garbagecapmargin ?? 0,
      },
      multiplier: { value: o.garbagemultiplier ?? 1, increase: o.garbageincrease ?? 0, marginTime: o.garbagemargin ?? 0 },
      boardWidth: o.boardwidth ?? 10,
      garbage: { speed: o.garbagespeed ?? 20, holeSize: o.garbageholesize ?? 1 },
      messiness: {
        change: o.messiness_change ?? 1, nosame: o.messiness_nosame ?? false, timeout: o.messiness_timeout ?? 0,
        within: o.messiness_inner ?? 0, center: o.messiness_center ?? false,
      },
      bombs: o.usebombs ?? false, seed: o.seed, rounding: o.roundmode ?? 'down',
      openerPhase: o.openerphase ?? 0, specialBonus: o.garbagespecialbonus ?? false,
    } as any,
    pc: o.allclears === false ? false : { garbage: o.allclear_garbage ?? 10, b2b: o.allclear_b2b ?? 0 },
    b2b: {
      chaining: o.b2bchaining ?? true,
      charging: o.b2bcharging ? { at: o.b2bcharge_at ?? 4, base: o.b2bcharge_base ?? 3 } : false,
    },
    gravity: { value: o.g ?? 0.02, increase: o.gincrease ?? 0, marginTime: o.gmargin ?? 0 },
    misc: {
      movement: {
        infinite: o.infinite_movement ?? false, lockResets: o.lockresets ?? 15, lockTime: o.locktime ?? 30,
        may20G: o.gravitymay20g ?? false,
      },
      allowed: {
        spin180: o.allow180 ?? true, hardDrop: o.allow_harddrop ?? true, hold: o.display_hold ?? true,
        undo: false, retry: false,
      },
      infiniteHold: o.infinite_hold ?? false, stride: o.stride ?? false, username: o.username, date: new Date(),
    },
    handling: (handling ?? o.handling) as any,
  } as any);
}

/** Cell contents as the renderer wants them: a mino letter, 'g' for garbage, '' for empty. */
export type Cells = string[][];

export const VISIBLE_ROWS = 22;

export function gridOf(e: Engine): Cells {
  const out: Cells = [];
  for (let y = 0; y < VISIBLE_ROWS; y++) {
    const row = e.board.state[y];
    out.push(row.map((t: Json) => (t ? (t.mino === 'gb' ? 'g' : t.mino) : '')));
  }
  return out;
}

export function bitsOf(e: Engine): Grid {
  const b = new Uint16Array(40);
  const st = e.board.state;
  for (let y = 0; y < Math.min(40, st.length); y++) {
    let m = 0;
    for (let x = 0; x < 10; x++) if (st[y][x]) m |= 1 << x;
    b[y] = m;
  }
  return b;
}

export function fallingCells(e: Engine): [number, number][] {
  try { return e.falling.absoluteBlocks as [number, number][]; } catch { return []; }
}

export function pendingGarbage(e: Engine): number {
  return (e.garbageQueue.queue as Json[]).reduce((s, g) => s + (g.amount ?? 0), 0);
}

export interface Decision {
  index: number;
  frame: number;
  current: Mino;
  hold: Mino | null;
  next: Mino[];
  bits: Grid;
  cells: Cells;
  chain: Chain;
  pending: number;
  /** Engine state just after the frame this piece spawned in. */
  snapshot: Json;
  /** What the player actually did with it. */
  placed?: { mino: Mino; cells: [number, number][]; usedHold: boolean; lines: number; spin: string; sent: number; frame: number };
}

export interface GarbageHit {
  /** Frame the garbage reached this player's queue. */
  frame: number;
  amount: number;
  from: number;
}

export interface Timeline {
  frames: number;
  /** Board after each change, with the frame it took effect. */
  boards: { frame: number; cells: Cells }[];
  /** Falling piece per frame: mino letter and cells, or null. */
  falling: ({ mino: Mino; cells: [number, number][] } | null)[];
  pendingByFrame: Uint8Array;
  decisions: Decision[];
  incoming: GarbageHit[];
  /** Attack this player sent (after cancelling), by frame. */
  sent: { frame: number; amount: number }[];
  /** Garbage rows that actually rose into this player's board. */
  tanked: { frame: number; amount: number }[];
  toppedOut: boolean;
}

/** Garbage the opponent sent, as replay events to feed a fresh engine. */
export function garbageEvents(pr: PlayerRound): Json[] {
  return pr.events.filter((e) => e.type === 'ige' && e.data?.data?.type === 'garbage');
}

export function simulate(pr: PlayerRound): Timeline {
  const e = makeEngine(pr);
  const ev = pr.events;
  const tl: Timeline = {
    frames: pr.frames, boards: [], falling: [], pendingByFrame: new Uint8Array(pr.frames + 2),
    decisions: [], incoming: [], sent: [], tanked: [], toppedOut: !pr.alive,
  };
  for (const g of ev) {
    if (g.type === 'ige' && g.data?.type === 'interaction' && g.data?.data?.type === 'garbage') {
      tl.incoming.push({ frame: g.frame, amount: g.data.data.amt, from: g.data.data.gameid });
    }
  }

  let pendingDecision: Decision | null = null;
  let current: Decision | null = null;
  let usedHold = false;
  let lockCells: [number, number][] = [];
  let lockMino: Mino = 't';
  let lockTarget: Decision | null = null;
  let lockHold = false;
  let boardDirty = true;

  const capture = () => {
    const d: Decision = {
      index: tl.decisions.length,
      frame: e.frame,
      current: e.falling.symbol as Mino,
      hold: (e.held as Mino | null) ?? null,
      next: (e.queue as unknown as Mino[]).slice(0, 5),
      bits: bitsOf(e),
      cells: gridOf(e),
      chain: { b2b: e.stats.b2b + 1, combo: e.stats.combo },
      pending: pendingGarbage(e),
      snapshot: null,
    };
    tl.decisions.push(d);
    pendingDecision = d;
    current = d;
    usedHold = false;
  };

  e.events.on('falling.new', ({ isHold }: { isHold: boolean }) => {
    if (isHold) { usedHold = true; return; }
    capture();
  });
  e.events.on('falling.lock.pre', () => {
    lockCells = fallingCells(e).map(([x, y]) => [x, y]);
    lockMino = e.falling.symbol as Mino;
    lockTarget = current;
    lockHold = usedHold;
  });
  e.events.on('falling.lock', (res: Json) => {
    boardDirty = true;
    const d = lockTarget as Decision | null;
    if (d && !d.placed) {
      d.placed = {
        mino: lockMino, cells: lockCells, usedHold: lockHold, lines: res.lines, spin: res.spin,
        sent: (res.rawGarbage as number[]).reduce((a, b) => a + b, 0), frame: e.frame,
      };
    }
  });
  e.events.on('garbage.tank', (g: Json) => { boardDirty = true; tl.tanked.push({ frame: e.frame, amount: g.amount }); });

  // The first piece is already falling before the first tick.
  capture();
  let i = 0;
  while (e.frame < pr.frames) {
    const fr: Json[] = [];
    while (i < ev.length && ev[i].frame <= e.frame) fr.push(ev[i++]);
    const f = e.frame;
    const res = e.tick(fr);
    for (const s of res.garbage.sent) if (s > 0) tl.sent.push({ frame: f, amount: s });
    if (pendingDecision) { (pendingDecision as Decision).snapshot = e.snapshot(); pendingDecision = null; }
    if (boardDirty) { tl.boards.push({ frame: f, cells: gridOf(e) }); boardDirty = false; }
    const cells = fallingCells(e);
    tl.falling[f] = cells.length ? { mino: e.falling.symbol as Mino, cells: cells.map(([x, y]) => [x, y]) } : null;
    tl.pendingByFrame[f] = Math.min(255, pendingGarbage(e));
  }
  // A piece that never locked (the round ended) isn't a decision worth grading.
  return tl;
}

/** Index into tl.boards of the board shown at frame f. */
export function boardAt(tl: Timeline, f: number): number {
  let lo = 0, hi = tl.boards.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tl.boards[mid].frame <= f) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
