// A small placement-suggestion bot that plays by TETR.IO's rules: SRS+ kicks
// (including its 180 table), all-mini+ spins, and its attack table. Pure, no
// DOM and no dependencies, so it runs in a web worker and in tests.
//
// Coordinates follow the replay engine: x grows right, y grows UP, row 0 is
// the bottom. A board is one 10-bit mask per row.
//
// Piece shapes and kick tables are TETR.IO's SRS+ data as published in the
// MIT-licensed Triangle.js engine (github.com/halp1/triangle).

export const W = 10;
export const H = 40;
export const FULL_ROW = (1 << W) - 1;

export type Mino = 'i' | 'j' | 'l' | 'o' | 's' | 't' | 'z';
export const MINOS: Mino[] = ['i', 'j', 'l', 'o', 's', 't', 'z'];
export type Rot = 0 | 1 | 2 | 3;
export type Spin = 'none' | 'mini' | 'full';
export type Board = Uint16Array;

type XY = readonly [number, number];

/** Box cells per rotation; absolute cell = (x + bx, y - by). */
export const STATES: Record<Mino, XY[][]> = {
  i: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]], [[3, 2], [2, 2], [1, 2], [0, 2]], [[1, 3], [1, 2], [1, 1], [1, 0]]],
  j: [[[0, 0], [0, 1], [1, 1], [2, 1]], [[2, 0], [1, 0], [1, 1], [1, 2]], [[2, 2], [2, 1], [1, 1], [0, 1]], [[0, 2], [1, 2], [1, 1], [1, 0]]],
  l: [[[2, 0], [0, 1], [1, 1], [2, 1]], [[2, 2], [1, 0], [1, 1], [1, 2]], [[0, 2], [2, 1], [1, 1], [0, 1]], [[0, 0], [1, 2], [1, 1], [1, 0]]],
  o: [[[0, 0], [1, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [0, 0], [0, 1]], [[1, 1], [0, 1], [1, 0], [0, 0]], [[0, 1], [0, 0], [1, 1], [1, 0]]],
  s: [[[1, 0], [2, 0], [0, 1], [1, 1]], [[2, 1], [2, 2], [1, 0], [1, 1]], [[1, 2], [0, 2], [2, 1], [1, 1]], [[0, 1], [0, 0], [1, 2], [1, 1]]],
  t: [[[1, 0], [0, 1], [1, 1], [2, 1]], [[2, 1], [1, 0], [1, 1], [1, 2]], [[1, 2], [2, 1], [1, 1], [0, 1]], [[0, 1], [1, 2], [1, 1], [1, 0]]],
  z: [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [2, 1], [1, 1], [1, 2]], [[2, 2], [1, 2], [1, 1], [0, 1]], [[0, 2], [0, 1], [1, 1], [1, 0]]],
};

const BOX_W: Record<Mino, number> = { i: 4, j: 3, l: 3, o: 2, s: 3, t: 3, z: 3 };

// Kick offsets after the in-place test, keyed `${from}${to}`. A kick (dx, dy)
// moves the piece to (x + dx, y - dy).
const KICKS: Record<string, XY[]> = {
  '01': [[-1, 0], [-1, -1], [0, 2], [-1, 2]], '10': [[1, 0], [1, 1], [0, -2], [1, -2]],
  '12': [[1, 0], [1, 1], [0, -2], [1, -2]], '21': [[-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '23': [[1, 0], [1, -1], [0, 2], [1, 2]], '32': [[-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '30': [[-1, 0], [-1, 1], [0, -2], [-1, -2]], '03': [[1, 0], [1, -1], [0, 2], [1, 2]],
  '02': [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0]], '13': [[1, 0], [1, -2], [1, -1], [0, -2], [0, -1]],
  '20': [[0, 1], [-1, 1], [1, 1], [-1, 0], [1, 0]], '31': [[-1, 0], [-1, -2], [-1, -1], [0, -2], [0, -1]],
};
const I_KICKS: Record<string, XY[]> = {
  '01': [[1, 0], [-2, 0], [-2, 1], [1, -2]], '10': [[-1, 0], [2, 0], [-1, 2], [2, -1]],
  '12': [[-1, 0], [2, 0], [-1, -2], [2, 1]], '21': [[-2, 0], [1, 0], [-2, -1], [1, 2]],
  '23': [[2, 0], [-1, 0], [2, -1], [-1, 2]], '32': [[1, 0], [-2, 0], [1, -2], [-2, 1]],
  '30': [[1, 0], [-2, 0], [1, 2], [-2, -1]], '03': [[-1, 0], [2, 0], [2, 1], [-1, -2]],
  '02': [[0, -1]], '13': [[1, 0]], '20': [[0, 1]], '31': [[-1, 0]],
};

export function emptyBoard(): Board {
  return new Uint16Array(H);
}

export function filled(b: Board, x: number, y: number): boolean {
  if (x < 0 || x >= W || y < 0) return true;
  if (y >= H) return false;
  return (b[y] >> x & 1) === 1;
}

export function fits(b: Board, m: Mino, rot: Rot, x: number, y: number): boolean {
  const s = STATES[m][rot];
  for (let i = 0; i < 4; i++) {
    const cx = x + s[i][0];
    const cy = y - s[i][1];
    if (cx < 0 || cx >= W || cy < 0) return false;
    if (cy < H && (b[cy] >> cx & 1)) return false;
  }
  return true;
}

export function cellsAt(m: Mino, rot: Rot, x: number, y: number): [number, number][] {
  return STATES[m][rot].map(([bx, by]) => [x + bx, y - by]);
}

/** Order-independent key for a set of cells. */
export function cellsKey(cells: readonly (readonly [number, number])[]): string {
  return cells.map(([x, y]) => y * W + x).sort((a, b) => a - b).join(',');
}

export function spawnOf(m: Mino): { x: number; y: number } {
  return { x: Math.floor(W / 2 - BOX_W[m] / 2), y: 22 };
}

export interface Placement {
  mino: Mino;
  rot: Rot;
  x: number;
  y: number;
  spin: Spin;
}

/** Where a new piece appears, bumped up a row if blocked; null = topped out. */
export function spawnAt(b: Board, m: Mino): { x: number; y: number } | null {
  const { x, y } = spawnOf(m);
  if (fits(b, m, 0, x, y)) return { x, y };
  return fits(b, m, 0, x, y + 1) ? { x, y: y + 1 } : null;
}

export interface Pose { rot: Rot; x: number; y: number }

/** Rotate by 1 (CW), 3 (CCW) or 2 (180), with kicks. `spin` is what locking there would score. */
export function turnPiece(b: Board, m: Mino, p: Pose, turn: 1 | 2 | 3): (Pose & { spin: Spin }) | null {
  if (m === 'o') return null;
  const rot = ((p.rot + turn) % 4) as Rot;
  const tests: XY[] = [[0, 0], ...(m === 'i' ? I_KICKS : KICKS)[`${p.rot}${rot}`]];
  for (let k = 0; k < tests.length; k++) {
    const x = p.x + tests[k][0], y = p.y - tests[k][1];
    if (fits(b, m, rot, x, y)) return { rot, x, y, spin: spinAt(b, m, rot, x, y, k - 1) };
  }
  return null;
}

function spinAt(b: Board, m: Mino, rot: Rot, x: number, y: number, kick: number): Spin {
  if (m === 't') {
    const cx = x + 1;
    const cy = y - 1;
    // Corners in y-up terms: tl, tr, br, bl.
    const c = [filled(b, cx - 1, cy + 1), filled(b, cx + 1, cy + 1), filled(b, cx + 1, cy - 1), filled(b, cx - 1, cy - 1)];
    if (c.filter(Boolean).length >= 3) {
      // Front corners are on the side the T's nub points to.
      const front: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0]];
      const [a, d] = front[rot];
      return (c[a] && c[d]) || kick === 3 ? 'full' : 'mini';
    }
  }
  // all-mini+: anything else that cannot move at all is a mini spin, a T with
  // fewer than three corners filled included.
  if (!fits(b, m, rot, x - 1, y) && !fits(b, m, rot, x + 1, y) && !fits(b, m, rot, x, y + 1) && !fits(b, m, rot, x, y - 1)) {
    return 'mini';
  }
  return 'none';
}

/**
 * Every resting spot a piece can reach from spawn by moving, rotating (with
 * kicks) and soft dropping. A spot reachable by a final rotation keeps the
 * spin it would score.
 */
export function placements(b: Board, m: Mino): Placement[] {
  const XO = 3;
  const XS = W + 6;
  const idx = (rot: number, x: number, y: number) => ((rot * XS) + x + XO) * (H + 4) + y;
  const seen = new Uint8Array(4 * XS * (H + 4));
  const kickOf = new Int8Array(4 * XS * (H + 4)).fill(-1);
  const sp = spawnOf(m);
  if (!fits(b, m, 0, sp.x, sp.y)) {
    // Top-out spawn; TETR.IO bumps the piece up, so try one row higher.
    if (!fits(b, m, 0, sp.x, sp.y + 1)) return [];
    sp.y += 1;
  }
  const qr: number[] = [], qx: number[] = [], qy: number[] = [];
  const push = (r: number, x: number, y: number, viaRot: boolean, kick: number) => {
    if (y >= H + 3) return;
    const i = idx(r, x, y);
    if (seen[i]) {
      if (viaRot && !(seen[i] & 2)) { seen[i] |= 2; kickOf[i] = kick; }
      return;
    }
    seen[i] = viaRot ? 3 : 1;
    if (viaRot) kickOf[i] = kick;
    qr.push(r); qx.push(x); qy.push(y);
  };
  push(0, sp.x, sp.y, false, -1);
  const table = m === 'i' ? I_KICKS : KICKS;
  for (let h = 0; h < qr.length; h++) {
    const r = qr[h] as Rot, x = qx[h], y = qy[h];
    if (fits(b, m, r, x - 1, y)) push(r, x - 1, y, false, -1);
    if (fits(b, m, r, x + 1, y)) push(r, x + 1, y, false, -1);
    let d = y;
    while (fits(b, m, r, x, d - 1)) d--;
    if (d !== y) push(r, x, d, false, -1);
    if (m === 'o') continue;
    for (const turn of [1, 3, 2]) {
      const to = ((r + turn) % 4) as Rot;
      if (fits(b, m, to, x, y)) { push(to, x, y, true, -1); continue; }
      const ks = table[`${r}${to}`];
      for (let k = 0; k < ks.length; k++) {
        const nx = x + ks[k][0], ny = y - ks[k][1];
        if (fits(b, m, to, nx, ny)) { push(to, nx, ny, true, k); break; }
      }
    }
  }
  const out: Placement[] = [];
  const done = new Set<string>();
  for (let h = 0; h < qr.length; h++) {
    const r = qr[h] as Rot, x = qx[h], y = qy[h];
    if (fits(b, m, r, x, y - 1)) continue;
    const i = idx(r, x, y);
    const spin = seen[i] & 2 ? spinAt(b, m, r, x, y, kickOf[i]) : 'none';
    // Symmetric pieces reach the same cells from different rotations.
    const key = cellsKey(cellsAt(m, r, x, y)) + spin;
    if (done.has(key)) continue;
    done.add(key);
    out.push({ mino: m, rot: r, x, y, spin });
  }
  return out;
}

export interface Clear {
  board: Board;
  lines: number;
  perfect: boolean;
}

export function place(b: Board, p: Placement): Clear {
  const nb = b.slice();
  for (const [x, y] of cellsAt(p.mino, p.rot, p.x, p.y)) if (y < H) nb[y] |= 1 << x;
  let lines = 0;
  let w = 0;
  for (let y = 0; y < H; y++) {
    if (nb[y] === FULL_ROW) { lines++; continue; }
    nb[w++] = nb[y];
  }
  for (; w < H; w++) nb[w] = 0;
  return { board: nb, lines, perfect: lines > 0 && nb[0] === 0 };
}

export interface Chain {
  b2b: number;
  combo: number;
}

/** TETR.IO attack for one lock (league rules, before garbage cancelling). */
export function attack(lines: number, spin: Spin, perfect: boolean, chain: Chain): { sent: number; next: Chain } {
  if (lines === 0) return { sent: 0, next: { b2b: chain.b2b, combo: -1 } };
  let base: number;
  if (spin === 'full') base = [0, 2, 4, 6, 8][lines] ?? 10;
  else if (spin === 'mini') base = [0, 0, 1, 2, 4][lines] ?? 4;
  else base = [0, 0, 1, 2, 4][lines] ?? 5;
  const hard = lines >= 4 || spin !== 'none';
  let b2b = chain.b2b;
  let surge = 0;
  if (hard) {
    if (b2b > 0) base += 1;
    b2b += 1;
  } else if (perfect) {
    // A perfect clear keeps the chain alive and counts towards it.
    b2b += 1;
    if (b2b > 1) base += 1;
  } else {
    // Breaking a long back-to-back releases its charge (surge). The first hard
    // clear only starts the chain, so B2B x4, where charging begins, is b2b 5.
    if (b2b > 4) surge = b2b - 1;
    b2b = 0;
  }
  const combo = chain.combo + 1;
  let sent = base > 0 ? Math.floor(base * (1 + 0.25 * combo)) : combo >= 2 ? Math.floor(Math.log1p(1.25 * combo)) : 0;
  sent += surge;
  if (perfect) sent += 5;
  return { sent, next: { b2b, combo } };
}

/** Column heights (number of rows up to and including the top filled cell). */
export function heights(b: Board): number[] {
  const h = new Array(W).fill(0);
  for (let y = H - 1; y >= 0; y--) {
    const row = b[y];
    if (!row) continue;
    for (let x = 0; x < W; x++) if (!h[x] && (row >> x & 1)) h[x] = y + 1;
  }
  return h;
}

/** Static board score; higher is better. */
export function evaluate(b: Board, chain: Chain): number {
  const h = heights(b);
  let holes = 0;
  let covered = 0;
  for (let x = 0; x < W; x++) {
    let above = 0;
    for (let y = h[x] - 1; y >= 0; y--) {
      if (b[y] >> x & 1) above++;
      else { holes++; covered += Math.min(above, 6); }
    }
  }
  // The well is the lowest column; it doesn't count toward bumpiness.
  let well = 0;
  for (let x = 1; x < W; x++) if (h[x] < h[well]) well = x;
  let bump = 0, bump2 = 0;
  let prev = -1;
  for (let x = 0; x < W; x++) {
    if (x === well) continue;
    if (prev >= 0) { const d = Math.abs(h[x] - h[prev]); bump += d; bump2 += d * d; }
    prev = x;
  }
  const others = h.filter((_, x) => x !== well);
  const minOther = Math.min(...others);
  const wellDepth = Math.min(Math.max(0, minOther - h[well]), 6);
  const maxH = Math.max(...h);
  const avgH = h.reduce((a, c) => a + c, 0) / W;
  let rowTrans = 0;
  for (let y = 0; y < maxH; y++) {
    // Transitions between filled and empty along the row, walls as filled.
    const r = (b[y] << 1) | 1 | (1 << (W + 1));
    rowTrans += popcount((r ^ (r >> 1)) & ((1 << (W + 1)) - 1));
  }
  let s = 0;
  s -= holes * 6;
  s -= covered * 0.6;
  s -= bump * 0.5 + bump2 * 0.15;
  s -= rowTrans * 0.25;
  s -= avgH * 0.4;
  s += wellDepth * 0.8;
  if (well === 0 || well === W - 1) s -= 0.5;
  if (maxH > 10) s -= (maxH - 10) * 2;
  if (maxH > 15) s -= (maxH - 15) * 6;
  s += Math.min(chain.b2b, 6) * 0.8;
  s += tSlotBonus(b, h);
  return s;
}

function popcount(n: number): number {
  let c = 0;
  while (n) { n &= n - 1; c++; }
  return c;
}

// Reward an open T-spin double slot: a T fits pointing down with both its
// overhang corners covered, and filling it would clear two rows.
function tSlotBonus(b: Board, h: number[]): number {
  let best = 0;
  for (let x = 0; x + 2 < W; x++) {
    const y = h[x + 1]; // row the T's stem would fill
    if (y < 1 || y + 1 >= H) continue;
    // Stem cell (x+1, y) and the row above (x..x+2, y+1) must be empty,
    // with the cells beside the stem filled.
    if (filled(b, x + 1, y) || !filled(b, x, y) || !filled(b, x + 2, y)) continue;
    if (filled(b, x, y + 1) || filled(b, x + 1, y + 1) || filled(b, x + 2, y + 1)) continue;
    if (!filled(b, x, y + 2) && !filled(b, x + 2, y + 2)) continue; // needs an overhang
    const r0 = (b[y] | (1 << (x + 1))) === FULL_ROW;
    const r1 = (b[y + 1] | (7 << x)) === FULL_ROW;
    const v = (r0 ? 2 : 0.5) + (r1 ? 2 : 0.5);
    if (v > best) best = v;
  }
  return best;
}

/** What the player has to work with at a decision point. */
export interface Situation {
  board: Board;
  current: Mino;
  hold: Mino | null;
  /** Upcoming pieces, nearest first. */
  next: Mino[];
  chain: Chain;
}

export interface Step {
  placement: Placement;
  /** True if this step swapped with hold first. */
  usedHold: boolean;
  lines: number;
  sent: number;
}

export interface Line {
  steps: Step[];
  score: number;
}

export interface SearchResult {
  best: Line | null;
  /** The best line for each distinct first move that survived the search. */
  alternatives: Line[];
  /** Best line that starts with `forced`, if asked for. */
  forced?: Line | null;
}

interface Node {
  board: Board;
  hold: Mino | null;
  qi: number; // index into the piece list of the piece to place next
  chain: Chain;
  acc: number;
  steps: Step[];
  value: number;
}

const ATTACK_WEIGHT = 3.5;

function reward(sent: number, lines: number, spin: Spin, maxH: number): number {
  let r = sent * ATTACK_WEIGHT;
  // Clearing without sending wastes a stack that could have sent more,
  // unless the stack is getting tall.
  if (lines > 0 && sent === 0 && spin === 'none' && maxH < 9) r -= 1.5 * lines;
  return r;
}

function hashNode(n: Node): string {
  let s = n.hold ?? '-';
  s += n.qi;
  s += ':' + n.chain.b2b;
  for (let y = 0; y < 24; y++) s += ',' + n.board[y];
  return s;
}

/**
 * Beam search over the current piece plus `previews` upcoming pieces, with
 * hold. Returns the best line and the best line per first move.
 */
export function search(
  sit: Situation, previews: number, opts: { beam?: number; forced?: { cells: string; usedHold: boolean } } = {},
): SearchResult {
  const beam = opts.beam ?? 160;
  const pieces: Mino[] = [sit.current, ...sit.next.slice(0, previews)];
  const root: Node = { board: sit.board, hold: sit.hold, qi: 0, chain: sit.chain, acc: 0, steps: [], value: 0 };

  const expand = (n: Node): Node[] => {
    const out: Node[] = [];
    const tryPiece = (m: Mino, hold: Mino | null, qi: number, usedHold: boolean) => {
      for (const p of placements(n.board, m)) {
        const c = place(n.board, p);
        const a = attack(c.lines, p.spin, c.perfect, n.chain);
        const hs = heights(c.board);
        const maxH = Math.max(...hs);
        if (maxH > 20) continue; // topped out
        const acc = n.acc + reward(a.sent, c.lines, p.spin, Math.max(...heights(n.board)));
        const steps = n.steps.concat({ placement: p, usedHold, lines: c.lines, sent: a.sent });
        out.push({ board: c.board, hold, qi, chain: a.next, acc, steps, value: acc + evaluate(c.board, a.next) });
      }
    };
    const cur = pieces[n.qi];
    tryPiece(cur, n.hold, n.qi + 1, false);
    if (n.hold === null) {
      if (n.qi + 1 < pieces.length && pieces[n.qi + 1] !== cur) tryPiece(pieces[n.qi + 1], cur, n.qi + 2, true);
    } else if (n.hold !== cur) {
      tryPiece(n.hold, cur, n.qi + 1, true);
    }
    return out;
  };

  const run = (start: Node[]): Node[] => {
    let frontier = start;
    let finished: Node[] = [];
    while (frontier.length) {
      const next: Node[] = [];
      const seen = new Set<string>();
      for (const n of frontier) {
        if (n.qi >= pieces.length) { finished.push(n); continue; }
        for (const c of expand(n)) {
          const k = hashNode(c);
          if (seen.has(k)) continue;
          seen.add(k);
          next.push(c);
        }
      }
      next.sort((a, b) => b.value - a.value);
      // Keep the best few lines for every first move so alternatives survive.
      const kept: Node[] = [];
      const perFirst = new Map<string, number>();
      for (const n of next) {
        const k = firstKey(n.steps[0]);
        const c = perFirst.get(k) ?? 0;
        if (kept.length < beam || c < 1) { kept.push(n); perFirst.set(k, c + 1); }
      }
      frontier = kept;
      if (!frontier.some((n) => n.qi < pieces.length)) { finished = finished.concat(frontier); break; }
    }
    return finished.sort((a, b) => b.value - a.value);
  };

  const rootKids = expand(root);
  const leaves = run(rootKids);
  const byFirst = new Map<string, Line>();
  for (const n of leaves) {
    const k = firstKey(n.steps[0]);
    if (!byFirst.has(k)) byFirst.set(k, { steps: n.steps, score: n.value });
  }
  const alternatives = [...byFirst.values()].sort((a, b) => b.score - a.score);
  const res: SearchResult = { best: alternatives[0] ?? null, alternatives };
  if (opts.forced) {
    const f = opts.forced;
    const starts = rootKids.filter((n) => n.steps[0].usedHold === f.usedHold && stepCells(n.steps[0]) === f.cells);
    if (!starts.length) res.forced = null;
    else {
      const k = firstKey(starts[0].steps[0]);
      res.forced = byFirst.get(k) ?? (() => {
        const l = run(starts)[0];
        return l ? { steps: l.steps, score: l.value } : null;
      })();
    }
  }
  return res;
}

export function stepCells(s: Step): string {
  const p = s.placement;
  return cellsKey(cellsAt(p.mino, p.rot, p.x, p.y));
}

function firstKey(s: Step): string {
  return (s.usedHold ? 'h' : '') + stepCells(s) + s.placement.spin;
}
