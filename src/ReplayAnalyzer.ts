// Replay analyzer page. Drop a TETR.IO replay, pick a round and a player,
// then:
//  - scrub through it piece by piece, with the garbage that player received
//    and the attack they sent marked on a timeline;
//  - turn on Analyze to see the bot's best placement for the piece in play,
//    looking 1, 2, 3 or 5 pieces ahead, and grade every move of the round;
//  - play the round yourself against a "ghost": same pieces, and the
//    opponent's garbage arriving at the same moments it did in the match.

import { cellsKey, Line, Mino, SearchResult, stepCells, cellsAt } from './bot/core';
import type { SearchRequest } from './bot/worker';
import {
  boardAt, Decision, fallingCells, garbageEvents, gridOf, makeEngine, parseReplay, pendingGarbage, PlayerRound,
  ReplayInfo, simulate, Timeline,
} from './replay/sim';
import { drawScene, drawStrip, Outline, placeOnCells, Scene, sizeSceneCanvas } from './replay/view';
import { Action, ACTIONS, keyLabel } from './input';
import { bindNumber, blurButtonsOnClick, loadSettings, renderBindings } from './settings';

const FRAME_MS = 1000 / 60;
const PREFS_KEY = 'tetris-practice:replay:prefs';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Prefs { previews: number; analyze: boolean; player: string; speed: number }

function loadPrefs(): Prefs {
  const d: Prefs = { previews: 3, analyze: true, player: '', speed: 1 };
  try { return { ...d, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }; } catch { return d; }
}
function savePrefs(p: Prefs): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

/** One worker per queue, so a whole-round analysis doesn't hold up the live view. */
class BotClient {
  private w: Worker;
  private nextId = 1;
  private waiting = new Map<number, (r: SearchResult) => void>();
  constructor() {
    this.w = new Worker(new URL('./bot/worker.ts', import.meta.url), { type: 'module' });
    this.w.onmessage = (e) => {
      const cb = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      cb?.(e.data.result);
    };
  }
  get busy(): boolean { return this.waiting.size > 0; }
  run(req: Omit<SearchRequest, 'id'>): Promise<SearchResult> {
    const id = this.nextId++;
    return new Promise((res) => { this.waiting.set(id, res); this.w.postMessage({ ...req, id }); });
  }
  reset(): void {
    this.w.terminate();
    this.waiting.clear();
    this.w = new Worker(new URL('./bot/worker.ts', import.meta.url), { type: 'module' });
    this.w.onmessage = (e) => {
      const cb = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      cb?.(e.data.result);
    };
  }
}

function forcedOf(d: Decision) {
  return d.placed ? { cells: cellsKey(d.placed.cells), usedHold: d.placed.usedHold } : undefined;
}

const MINO_NAME = (m: string) => m.toUpperCase();

function describeStep(line: Line, i: number): string {
  const s = line.steps[i];
  const p = s.placement;
  const bits: string[] = [];
  if (s.usedHold) bits.push('hold, then');
  bits.push(MINO_NAME(p.mino));
  if (p.spin !== 'none' && s.lines > 0) bits.push(p.spin === 'full' ? `${MINO_NAME(p.mino)}-spin` : 'spin mini');
  if (s.lines) bits.push(['', 'single', 'double', 'triple', 'quad'][s.lines] ?? `${s.lines} lines`);
  if (s.sent) bits.push(`sends ${s.sent}`);
  return bits.join(' ');
}

function grade(loss: number): { label: string; cls: string } {
  if (loss <= 0.01) return { label: 'best', cls: 'g-best' };
  if (loss < 3) return { label: 'good', cls: 'g-good' };
  if (loss < 8) return { label: 'inaccuracy', cls: 'g-inacc' };
  return { label: 'mistake', cls: 'g-miss' };
}

function fmtTime(frames: number): string {
  const s = frames / 60;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

export function startReplayAnalyzer(): void {
  blurButtonsOnClick();
  const settings = loadSettings();
  const prefs = loadPrefs();
  const canvas = $<HTMLCanvasElement>('board');
  const ctx = canvas.getContext('2d')!;
  sizeSceneCanvas(canvas);
  const strip = $<HTMLCanvasElement>('strip');
  strip.width = canvas.width;
  const slider = $<HTMLInputElement>('scrub');

  const live = new BotClient();
  const batch = new BotClient();

  let info: ReplayInfo | null = null;
  let round = 0;
  let player = 0;
  let pr: PlayerRound | null = null;
  let tl: Timeline | null = null;
  let frame = 0;
  let playing = false;
  let lineStep = 0; // which step of the suggested line is previewed
  const cache = new Map<string, SearchResult>();
  let review: { loss: number; result: SearchResult }[] = [];
  let reviewGen = 0;

  // ---------- loading ----------

  const drop = $('drop');
  const fileInput = $<HTMLInputElement>('file');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer?.files?.[0];
    if (f) void loadFile(f);
  });
  // Dropping anywhere on the page works too.
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) void loadFile(f);
  });
  fileInput.onchange = () => { const f = fileInput.files?.[0]; if (f) void loadFile(f); };

  async function loadFile(f: File): Promise<void> {
    $('loadError').textContent = '';
    try {
      info = parseReplay(JSON.parse(await f.text()));
    } catch (err) {
      $('loadError').textContent = err instanceof Error ? err.message : String(err);
      return;
    }
    stopGhost();
    $('replayTitle').textContent = info.title;
    const roundSel = $<HTMLSelectElement>('round');
    roundSel.innerHTML = '';
    info.rounds.forEach((r, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      const winner = r.find((p) => p.alive)?.username;
      o.textContent = `Round ${i + 1}${winner && r.length > 1 ? ` (${winner} won)` : ''}`;
      roundSel.append(o);
    });
    const names = info.rounds[0].map((p) => p.username);
    const playerSel = $<HTMLSelectElement>('player');
    playerSel.innerHTML = '';
    names.forEach((n, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = n;
      playerSel.append(o);
    });
    round = 0;
    player = Math.max(0, names.indexOf(prefs.player));
    roundSel.value = String(round);
    playerSel.value = String(player);
    $('workspace').hidden = false;
    drop.classList.add('compact');
    $('dropName').textContent = `Loaded ${f.name}.`;
    loadRound();
  }

  $<HTMLSelectElement>('round').onchange = (e) => { round = Number((e.target as HTMLSelectElement).value); loadRound(); };
  $<HTMLSelectElement>('player').onchange = (e) => {
    player = Number((e.target as HTMLSelectElement).value);
    prefs.player = info!.rounds[round][player].username;
    savePrefs(prefs);
    loadRound();
  };

  function loadRound(): void {
    if (!info) return;
    stopGhost();
    const r = info.rounds[round];
    // Rounds list players in their own order; follow the chosen name.
    const name = info.rounds[0][player]?.username;
    pr = r.find((p) => p.username === name) ?? r[Math.min(player, r.length - 1)];
    tl = simulate(pr);
    frame = 0;
    playing = false;
    cache.clear();
    review = [];
    reviewGen++;
    batch.reset();
    $('reviewOut').innerHTML = '';
    $('reviewStatus').textContent = '';
    slider.max = String(tl.frames - 1);
    const got = tl.incoming.reduce((a, g) => a + g.amount, 0);
    const sent = tl.sent.reduce((a, g) => a + g.amount, 0);
    $('roundSummary').textContent =
      `${fmtTime(tl.frames)} · ${tl.decisions.length} pieces · received ${got} lines of garbage in ${tl.incoming.length} attacks · sent ${sent} · ${pr.alive ? 'survived' : 'topped out'}`;
    renderGarbageList();
    show();
  }

  function renderGarbageList(): void {
    const ul = $('garbageList');
    ul.innerHTML = '';
    for (const g of tl!.incoming) {
      const li = document.createElement('button');
      li.type = 'button';
      li.className = 'chip';
      li.textContent = `${fmtTime(g.frame)} +${g.amount}`;
      li.onclick = () => { playing = false; frame = g.frame; show(); };
      ul.append(li);
    }
    if (!tl!.incoming.length) ul.textContent = 'No garbage received this round.';
  }

  // ---------- viewer ----------

  function decisionAt(f: number): Decision | null {
    if (!tl) return null;
    let d: Decision | null = null;
    for (const x of tl.decisions) { if (x.frame <= f) d = x; else break; }
    return d;
  }

  function stepPiece(dir: 1 | -1): void {
    if (!tl) return;
    playing = false;
    const d = decisionAt(frame);
    const i = d ? d.index + dir : 0;
    const t = tl.decisions[Math.max(0, Math.min(tl.decisions.length - 1, i))];
    frame = t.frame;
    show();
  }

  $('prev').onclick = () => stepPiece(-1);
  $('next').onclick = () => stepPiece(1);
  $('play').onclick = () => togglePlay();
  slider.oninput = () => { playing = false; frame = Number(slider.value); show(); };
  const speedSel = $<HTMLSelectElement>('speed');
  speedSel.value = String(prefs.speed);
  speedSel.onchange = () => { prefs.speed = Number(speedSel.value); savePrefs(prefs); };
  strip.onclick = (e) => {
    if (!tl) return;
    const r = strip.getBoundingClientRect();
    frame = Math.round(((e.clientX - r.left) / r.width) * (tl.frames - 1));
    playing = false;
    show();
  };

  function togglePlay(): void {
    if (!tl) return;
    playing = !playing;
    if (playing && frame >= tl.frames - 1) frame = 0;
    lastT = performance.now();
    show();
  }

  let lastT = performance.now();
  let acc = 0;
  function loop(t: number): void {
    if (ghost) ghostLoop(t);
    else if (playing && tl) {
      acc += (t - lastT) * prefs.speed;
      const steps = Math.floor(acc / FRAME_MS);
      if (steps > 0) {
        acc -= steps * FRAME_MS;
        frame = Math.min(tl.frames - 1, frame + steps);
        if (frame >= tl.frames - 1) playing = false;
        show();
      }
    }
    lastT = t;
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  const previewsSel = $<HTMLSelectElement>('previews');
  previewsSel.value = String(prefs.previews);
  previewsSel.onchange = () => {
    prefs.previews = Number(previewsSel.value);
    savePrefs(prefs);
    review = [];
    reviewGen++;
    batch.reset();
    $('reviewOut').innerHTML = '';
    $('reviewStatus').textContent = '';
    show();
  };
  const analyzeBox = $<HTMLInputElement>('analyze');
  analyzeBox.checked = prefs.analyze;
  analyzeBox.onchange = () => { prefs.analyze = analyzeBox.checked; savePrefs(prefs); show(); };
  $('lineNext').onclick = () => { lineStep++; show(false); };
  $('linePrev').onclick = () => { lineStep = Math.max(0, lineStep - 1); show(false); };

  let lastDecisionShown = -1;

  function show(resetLine = true): void {
    if (!tl || ghost) return;
    slider.value = String(frame);
    $('play').textContent = playing ? '❚❚' : '▶';
    $('clock').textContent = `${fmtTime(frame)} / ${fmtTime(tl.frames)}`;
    const d = decisionAt(frame);
    if (d && d.index !== lastDecisionShown) { lastDecisionShown = d.index; if (resetLine) lineStep = 0; }
    $('pieceNo').textContent = d ? `Piece ${d.index + 1} of ${tl.decisions.length}` : '';

    const marks = review.map((r, i) => {
      const g = grade(r.loss);
      return g.cls === 'g-miss' ? { frame: tl!.decisions[i].frame, color: '#e0c070' } : null;
    }).filter(Boolean) as { frame: number; color: string }[];
    drawStrip(strip, tl.frames, tl.incoming, tl.sent, marks, frame);

    const scene: Scene = {
      cells: tl.boards[boardAt(tl, frame)]?.cells ?? [],
      falling: tl.falling[frame] ?? null,
      shadow: true,
      pending: tl.pendingByFrame[frame],
    };
    if (d) { scene.hold = d.hold; scene.next = d.next; }

    // Garbage coming up soon.
    const soon = tl.incoming.filter((g) => g.frame > frame && g.frame - frame <= 120);
    $('incomingSoon').textContent = soon.length ? `Incoming in ${((soon[0].frame - frame) / 60).toFixed(1)}s: +${soon[0].amount}` : '';

    if (d && prefs.analyze && !playing) {
      // While analyzing, show the piece at spawn on the board it was dealt.
      const res = cache.get(keyOf(d));
      scene.cells = d.cells;
      scene.falling = null;
      scene.pending = d.pending;
      if (res) renderAnalysis(d, res, scene);
      else {
        $('analysis').innerHTML = '<p class="muted">Thinking…</p>';
        void requestAnalysis(d);
      }
    } else {
      $('analysis').innerHTML = prefs.analyze ? '<p class="muted">Pause to see the best placement for the piece in play.</p>' : '<p class="muted">Analyze is off.</p>';
    }
    drawScene(ctx, scene);
  }

  const keyOf = (d: Decision) => `${d.index}|${prefs.previews}`;

  async function requestAnalysis(d: Decision): Promise<void> {
    const k = keyOf(d);
    if (pendingKeys.has(k)) return;
    // Only the piece on screen matters; drop a search for one we've moved past.
    if (live.busy) { live.reset(); pendingKeys.clear(); }
    pendingKeys.add(k);
    const fromReview = review[d.index]?.result;
    const res = fromReview ?? await live.run({
      sit: { board: d.bits, current: d.current, hold: d.hold, next: d.next, chain: d.chain },
      previews: prefs.previews,
      forced: forcedOf(d),
    });
    pendingKeys.delete(k);
    if (!tl || !tl.decisions.includes(d)) return;
    cache.set(k, res);
    if (decisionAt(frame) === d) show(false);
  }
  const pendingKeys = new Set<string>();

  function renderAnalysis(d: Decision, res: SearchResult, scene: Scene): void {
    const out = $('analysis');
    const best = res.best;
    if (!best) { out.innerHTML = '<p class="muted">No legal placement (topped out).</p>'; return; }
    const step = Math.min(lineStep, best.steps.length - 1);
    // Board after the steps before the previewed one.
    let cells = d.cells;
    for (let i = 0; i < step; i++) {
      const p = best.steps[i].placement;
      cells = placeOnCells(cells, p.mino, cellsAt(p.mino, p.rot, p.x, p.y));
    }
    scene.cells = cells;
    const outlines: Outline[] = [];
    const sp = best.steps[step].placement;
    outlines.push({ cells: cellsAt(sp.mino, sp.rot, sp.x, sp.y), color: 'orange', fill: true });
    if (step === 0 && d.placed) {
      const same = cellsKey(d.placed.cells) === stepCells(best.steps[0]) && d.placed.usedHold === best.steps[0].usedHold;
      if (!same) outlines.push({ cells: d.placed.cells, color: '#5fb3b3' });
    }
    scene.outlines = outlines;
    if (step > 0) { scene.hold = null; scene.next = []; }

    const loss = res.forced ? Math.max(0, best.score - res.forced.score) : null;
    const g = loss === null ? null : grade(loss);
    const lines = best.steps.map((_, i) => `<li${i === step ? ' class="cur"' : ''}>${describeStep(best, i)}</li>`).join('');
    const alts = res.alternatives.slice(1, 4).map((a) => `<li>${describeStep(a, 0)} <span class="muted">(${(a.score - best.score).toFixed(1)})</span></li>`).join('');
    let you = '';
    if (d.placed) {
      const yourLine = res.forced ? describeStep(res.forced, 0) : 'a placement the bot could not reach';
      you = `<p><span class="swatch" style="background:#5fb3b3"></span>You: ${yourLine}${g ? ` <span class="gtag ${g.cls}">${g.label}</span>` : ''}${loss && loss > 0.01 ? ` <span class="muted">(−${loss.toFixed(1)})</span>` : ''}</p>`;
    }
    out.innerHTML = `
      <p><span class="swatch" style="background:orange"></span>Best with ${prefs.previews} preview${prefs.previews > 1 ? 's' : ''}: ${describeStep(best, 0)}</p>
      ${you}
      <p class="muted">Bot's plan (step ${step + 1} of ${best.steps.length} shown):</p>
      <ol class="plan">${lines}</ol>
      ${alts ? `<p class="muted">Other good first moves:</p><ul class="plan">${alts}</ul>` : ''}`;
    $<HTMLButtonElement>('linePrev').disabled = step === 0;
    $<HTMLButtonElement>('lineNext').disabled = step >= best.steps.length - 1;
  }

  // ---------- whole-round review ----------

  $('reviewBtn').onclick = () => void runReview();

  async function runReview(): Promise<void> {
    if (!tl) return;
    const gen = ++reviewGen;
    batch.reset();
    review = [];
    const ds = tl.decisions.filter((d) => d.placed);
    const status = $('reviewStatus');
    for (let i = 0; i < ds.length; i++) {
      status.textContent = `Analyzing piece ${i + 1} of ${ds.length}…`;
      const d = ds[i];
      const res = cache.get(keyOf(d)) ?? await batch.run({
        sit: { board: d.bits, current: d.current, hold: d.hold, next: d.next, chain: d.chain },
        previews: prefs.previews,
        forced: forcedOf(d),
      });
      if (gen !== reviewGen) return;
      cache.set(keyOf(d), res);
      const loss = res.best && res.forced ? Math.max(0, res.best.score - res.forced.score) : 0;
      review[d.index] = { loss, result: res };
      if (i % 5 === 4) show(false);
    }
    const graded = review.filter(Boolean);
    const counts: Record<string, number> = { best: 0, good: 0, inaccuracy: 0, mistake: 0 };
    for (const r of graded) counts[grade(r.loss).label]++;
    status.textContent =
      `${graded.length} moves: ${counts.best} best, ${counts.good} good, ${counts.inaccuracy} inaccuracies, ${counts.mistake} mistakes (bot looking ${prefs.previews} ahead).`;
    const worst = review.map((r, i) => ({ r, i })).filter((x) => x.r && x.r.loss >= 3).sort((a, b) => b.r.loss - a.r.loss).slice(0, 12);
    const out = $('reviewOut');
    out.innerHTML = '';
    for (const { r, i } of worst) {
      const d = tl.decisions[i];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      const g = grade(r.loss);
      b.innerHTML = `<span class="gtag ${g.cls}">${g.label}</span> #${i + 1} ${MINO_NAME(d.current)} at ${fmtTime(d.frame)} (−${r.loss.toFixed(1)})`;
      b.onclick = () => { playing = false; frame = d.frame; analyzeBox.checked = prefs.analyze = true; show(); };
      out.append(b);
    }
    show(false);
  }

  // ---------- ghost run ----------

  interface Ghost {
    engine: ReturnType<typeof makeEngine>;
    events: any[];
    ei: number;
    keys: any[];
    startFrame: number;
    countdown: number; // ms left before the clock starts
    lastTick: number;
    sent: number;
    tanked: number;
    pieces: number;
    over: string | null;
    from: Decision | null;
  }
  let ghost: Ghost | null = null;

  const ENGINE_KEYS: Partial<Record<Action, string>> = {
    left: 'moveLeft', right: 'moveRight', soft: 'softDrop', cw: 'rotateCW', ccw: 'rotateCCW',
    flip: 'rotate180', drop: 'hardDrop', hold: 'hold',
  };

  function handling() {
    return {
      das: Math.max(1, Math.round(settings.das / FRAME_MS)), arr: Math.round(settings.arr / FRAME_MS),
      dcd: 0, sdf: settings.sdf || 41, safelock: false, cancel: false, may20g: true, irs: 'tap', ihs: 'tap',
    };
  }

  function startGhost(from: Decision | null): void {
    if (!pr || !tl) return;
    playing = false;
    const engine = makeEngine(pr, handling());
    let startFrame = 0;
    if (from) {
      engine.fromSnapshot(from.snapshot);
      // The snapshot carries the original player's held keys; drop them.
      engine.input.lShift.held = false;
      engine.input.rShift.held = false;
      for (const k of Object.keys(engine.input.keys)) (engine.input.keys as any)[k] = false;
      engine.handling = handling() as any;
      startFrame = engine.frame;
    }
    const events = garbageEvents(pr).filter((e) => e.frame >= startFrame);
    ghost = {
      engine, events, ei: 0, keys: [], startFrame, countdown: 2000, lastTick: performance.now(),
      sent: 0, tanked: 0, pieces: 0, over: null, from,
    };
    engine.events.on('falling.lock', (res: any) => {
      if (!ghost) return;
      ghost.pieces++;
      if (res.topout) endGhost('Topped out');
    });
    engine.events.on('garbage.tank', (g: any) => { if (ghost) ghost.tanked += g.amount; });
    document.body.classList.add('ghosting');
    $('keysHint').textContent = `Keys: ${(['left', 'right', 'soft', 'drop', 'ccw', 'cw', 'flip', 'hold', 'restart'] as Action[])
      .map((a) => `${keyLabel(settings.bindings[a])} ${a === 'restart' ? 'retry' : a}`).join(' · ')} · Esc quit`;
    $('ghostPanel').hidden = false;
    $('viewerPanel').hidden = true;
    renderGhostHud();
  }

  function stopGhost(): void {
    if (!ghost) return;
    ghost = null;
    document.body.classList.remove('ghosting');
    $('ghostPanel').hidden = true;
    $('viewerPanel').hidden = false;
    show();
  }

  function endGhost(reason: string): void {
    if (!ghost || ghost.over) return;
    ghost.over = reason;
    renderGhostHud();
  }

  function ghostTick(g: Ghost): void {
    const e = g.engine;
    const frames = g.keys.splice(0);
    while (g.ei < g.events.length && g.events[g.ei].frame <= e.frame) frames.push(g.events[g.ei++]);
    const res = e.tick(frames);
    for (const s of res.garbage.sent) g.sent += s;
    if (!g.over) {
      let topped = false;
      try { topped = e.toppedOut; } catch { topped = true; }
      if (topped) endGhost('Topped out');
      else if (e.frame >= tl!.frames) {
        endGhost(pr!.alive ? 'Reached the end of the round' : `Survived past the moment ${pr!.username} topped out`);
      }
    }
  }

  function ghostLoop(t: number): void {
    const g = ghost!;
    if (!g.over) {
      if (g.countdown > 0) {
        g.countdown -= t - g.lastTick;
        g.lastTick = t;
      } else {
        let n = 0;
        while (t - g.lastTick >= FRAME_MS && n < 10 && !g.over) { ghostTick(g); g.lastTick += FRAME_MS; n++; }
        if (n >= 10) g.lastTick = t; // fell behind (tab hidden); don't race to catch up
      }
    }
    drawGhost();
    renderGhostHud();
  }

  function drawGhost(): void {
    const g = ghost!;
    const e = g.engine;
    const cells = fallingCells(e);
    drawScene(ctx, {
      cells: gridOf(e),
      falling: g.over ? null : { mino: e.falling.symbol as Mino, cells },
      shadow: true,
      hold: (e.held as Mino | null) ?? null,
      holdLocked: e.holdLocked,
      next: (e.queue as unknown as Mino[]).slice(0, 5),
      pending: pendingGarbage(e),
      banner: g.over ? 'GAME OVER' : g.countdown > 0 ? String(Math.ceil(g.countdown / 1000)) : undefined,
    });
    drawStrip(strip, tl!.frames, tl!.incoming, tl!.sent, [], e.frame);
  }

  let hudCache = '';
  function renderGhostHud(): void {
    const g = ghost;
    if (!g || !tl || !pr) return;
    const f = g.engine.frame;
    const origSent = tl.sent.filter((s) => s.frame >= g.startFrame && s.frame < f).reduce((a, s) => a + s.amount, 0);
    const origTanked = tl.tanked.filter((s) => s.frame >= g.startFrame && s.frame < f).reduce((a, s) => a + s.amount, 0);
    const next = g.events.find((ev) => ev.frame > f && ev.data?.type === 'interaction');
    const html = `
      <p>${fmtTime(f)} / ${fmtTime(tl.frames)} ${g.from ? `<span class="muted">(from piece ${g.from.index + 1})</span>` : ''}</p>
      <table class="cmp">
        <tr><th></th><th>You</th><th>${pr.username}</th></tr>
        <tr><td>Attack sent</td><td>${g.sent}</td><td>${origSent}</td></tr>
        <tr><td>Garbage taken</td><td>${g.tanked}</td><td>${origTanked}</td></tr>
      </table>
      <p>${next ? `Next garbage: +${next.data.data.amt} in ${((next.frame - f) / 60).toFixed(1)}s` : 'No more garbage coming.'}</p>
      ${g.over ? `<p class="result">${g.over} at ${fmtTime(f)}. ${pr.alive ? '' : `${pr.username} topped out at ${fmtTime(tl.frames)}.`}</p>` : ''}`;
    if (html !== hudCache) { $('ghostHud').innerHTML = html; hudCache = html; }
  }

  $('ghostStart').onclick = () => startGhost(null);
  $('ghostHere').onclick = () => startGhost(decisionAt(frame));
  $('ghostRetry').onclick = () => { const from = ghost?.from ?? null; stopGhost(); startGhost(from); };
  $('ghostQuit').onclick = () => stopGhost();

  const actionFor = (code: string): Action | null => {
    for (const a of ACTIONS) if (settings.bindings[a] === code) return a;
    return null;
  };
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    if (ghost) {
      if (e.code === 'Escape') { stopGhost(); return; }
      const a = actionFor(e.code);
      if (!a) return;
      e.preventDefault();
      if (e.repeat) return;
      if (a === 'restart') { const from = ghost.from; stopGhost(); startGhost(from); return; }
      const key = ENGINE_KEYS[a];
      if (!key || ghost.over || ghost.countdown > 0) return;
      const sub = Math.min(0.99, Math.max(0, (performance.now() - ghost.lastTick) / FRAME_MS));
      ghost.keys.push({ frame: ghost.engine.frame, type: 'keydown', data: { key, subframe: Math.round(sub * 10) / 10 } });
      return;
    }
    if (!tl) return;
    if (e.code === 'ArrowLeft' || e.code === 'KeyJ') { e.preventDefault(); stepPiece(-1); }
    else if (e.code === 'ArrowRight' || e.code === 'KeyK') { e.preventDefault(); stepPiece(1); }
    else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  });
  window.addEventListener('keyup', (e) => {
    if (!ghost) return;
    const a = actionFor(e.code);
    const key = a && ENGINE_KEYS[a];
    if (!key) return;
    e.preventDefault();
    const sub = Math.min(0.99, Math.max(0, (performance.now() - ghost.lastTick) / FRAME_MS));
    ghost.keys.push({ frame: ghost.engine.frame, type: 'keyup', data: { key, subframe: Math.round(sub * 10) / 10 } });
  });
  window.addEventListener('blur', () => {
    // Release everything so a key held while switching tabs doesn't stick.
    if (!ghost) return;
    for (const key of Object.values(ENGINE_KEYS)) ghost.keys.push({ frame: ghost.engine.frame, type: 'keyup', data: { key, subframe: 0 } });
  });

  // ---------- settings ----------

  const kbStub = { handling: settings, enabled: true } as any;
  bindNumber('das', 'das', settings, kbStub);
  bindNumber('arr', 'arr', settings, kbStub);
  bindNumber('sdf', 'sdf', settings, kbStub);
  renderBindings('bindings', settings, kbStub);

  drawScene(ctx, { cells: [], banner: 'DROP A REPLAY' });
}
