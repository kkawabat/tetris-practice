// Finesse trainer page: one card per (piece, landing spot), scheduled by
// spaced repetition. Place the piece on the outlined target in the fewest
// presses; misses and slow placements come back sooner.

import {
  Board, cellsKey, cellsOf, emptyBoard, hardDrop, HEIGHT, HIDDEN, Piece, PieceType, PIECES,
  rotate, shift, shiftToWall, spawnPiece, WIDTH,
} from './engine';
import { allPlacements, MOVE_LABELS, optimalTable, Placement, solveFinesse } from './finesse';
import {
  ACTION_LABELS, ACTIONS, Action, Bindings, DEFAULT_BINDINGS, Handling, Keyboard, keyLabel,
} from './input';
import { DeckState, Grade, loadDeck, mastery, newDeck, pickNext, review, saveDeck } from './scheduler';

const DECK_KEY = 'tetris-practice:finesse:deck';
const SETTINGS_KEY = 'tetris-practice:settings';

interface Settings extends Handling {
  allow180: boolean;
  /** Placement time at or under which a clean placement grades "easy". */
  easyMs: number;
  /** ...and at or under which it grades "good"; slower is "hard". */
  goodMs: number;
  bindings: Bindings;
}

const DEFAULT_SETTINGS: Settings = {
  das: 133, arr: 0, allow180: false, easyMs: 900, goodMs: 1800, bindings: { ...DEFAULT_BINDINGS },
};

// Our own palette, toned to sit on the site's dark grey.
export const PIECE_COLORS: Record<PieceType, string> = {
  I: '#5fb3b3', O: '#e0c070', T: '#b07cc6', S: '#8fbf6a', Z: '#d9776b', J: '#6f8fd6', L: '#e39a5a',
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...s, bindings: { ...DEFAULT_BINDINGS, ...(s.bindings ?? {}) } };
    }
  } catch { /* fall through */ }
  return { ...DEFAULT_SETTINGS, bindings: { ...DEFAULT_BINDINGS } };
}

function saveSettings(s: Settings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

export function gradeAttempt(
  correctSpot: boolean, presses: number, optimal: number, ms: number, s: Pick<Settings, 'easyMs' | 'goodMs'>, restarted: boolean,
): Grade {
  if (!correctSpot || presses > optimal) return 'again';
  if (restarted) return 'hard';
  if (ms <= s.easyMs) return 'easy';
  if (ms <= s.goodMs) return 'good';
  return 'hard';
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function startFinesseTrainer(): void {
  const settings = loadSettings();
  let deck: DeckState = loadDeck(DECK_KEY);
  const placements = allPlacements();
  const byId = new Map(placements.map((p) => [p.id, p]));
  let optimal = optimalTable(settings.allow180);
  let enabledPieces = new Set<PieceType>(PIECES);

  const board: Board = emptyBoard();
  const canvas = $<HTMLCanvasElement>('board');
  const ctx = canvas.getContext('2d')!;

  let card: Placement;
  let piece: Piece;
  let presses = 0;
  let spawnedAt = 0;
  let firstInputAt = 0;
  let restarted = false;
  let state: 'playing' | 'result' = 'playing';
  let lastId: string | undefined;
  let flash: { cells: ReturnType<typeof cellsOf>; ok: boolean } | null = null;

  const activeIds = () => placements.filter((p) => enabledPieces.has(p.type)).map((p) => p.id);

  function nextCard(): void {
    const ids = activeIds();
    const id = pickNext(deck, ids, Math.random, lastId);
    card = byId.get(id)!;
    lastId = id;
    resetPiece();
    restarted = false;
    flash = null;
    state = 'playing';
    $('result').textContent = '';
    $('solution').textContent = '';
    renderStats();
  }

  function resetPiece(): void {
    piece = spawnPiece(card.type);
    presses = 0;
    spawnedAt = performance.now();
    firstInputAt = 0;
    kb.releaseAll();
    renderHud();
  }

  const kb = new Keyboard(
    {
      shift: (dir) => {
        if (state !== 'playing') return false;
        const q = shift(board, piece, dir);
        if (q) piece = q;
        return !!q;
      },
      shiftToWall: (dir) => { if (state === 'playing') piece = shiftToWall(board, piece, dir); },
      pressed: (a: Action) => {
        if (state !== 'playing') return;
        if (a === 'flip' && !settings.allow180) return;
        if (!firstInputAt) firstInputAt = performance.now();
        presses++;
        renderHud();
      },
      action: (a) => {
        if (state === 'result') {
          if (a === 'drop' || a === 'restart') nextCard();
          return;
        }
        if (a === 'cw' || a === 'ccw' || (a === 'flip' && settings.allow180)) {
          const q = rotate(board, piece, a === 'cw' ? 1 : a === 'ccw' ? -1 : 2);
          if (q) piece = q;
        } else if (a === 'restart') {
          restarted = true;
          resetPiece();
        } else if (a === 'drop') {
          lock();
        }
      },
    },
    settings.bindings,
    settings,
  );

  function lock(): void {
    const landed = hardDrop(board, piece);
    const cells = cellsOf(landed);
    const ok = cellsKey(cells) === cellsKey(card.cells);
    const best = optimal.get(card.id) ?? 0;
    const ms = performance.now() - spawnedAt;
    const grade = gradeAttempt(ok, presses, best, ms, settings, restarted);
    const after = review(deck, card.id, grade);
    saveDeck(DECK_KEY, deck);
    flash = { cells, ok: ok && presses <= best };
    state = 'result';

    const verdict = !ok ? 'Wrong spot' : presses > best ? `${presses} presses, best is ${best}` : `Clean, ${presses}/${best}`;
    $('result').innerHTML = `<span class="grade grade-${grade}">${grade}</span> ${verdict} · ${(ms / 1000).toFixed(2)}s · back in ${after.interval} rounds`;
    if (grade === 'again') {
      const sol = solveFinesse(card, settings.allow180) ?? [];
      $('solution').textContent = sol.length ? `Shortest: ${sol.map((m) => MOVE_LABELS[m]).join('  ')}` : 'Shortest: just drop';
    }
    renderStats();
    if (grade !== 'again') setTimeout(() => { if (state === 'result' && lastId === card.id) nextCard(); }, 450);
  }

  // ---- rendering ----

  const CELL = 26;
  canvas.width = WIDTH * CELL;
  canvas.height = HEIGHT * CELL;

  function drawCell(x: number, y: number, fill: string, alpha = 1): void {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    ctx.globalAlpha = 1;
  }

  function draw(): void {
    ctx.fillStyle = '#1e1e1e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#262626';
    ctx.fillRect(0, 0, canvas.width, HIDDEN * CELL);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    for (let x = 1; x < WIDTH; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, 0); ctx.lineTo(x * CELL, canvas.height); ctx.stroke(); }
    for (let y = 1; y < HEIGHT; y++) { ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(canvas.width, y * CELL); ctx.stroke(); }

    if (card) {
      // target outline
      ctx.strokeStyle = 'orange';
      ctx.lineWidth = 2;
      for (const [x, y] of card.cells) ctx.strokeRect(x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6);
      ctx.lineWidth = 1;
    }
    const color = card ? PIECE_COLORS[card.type] : '#888';
    if (state === 'playing' && piece) {
      for (const [x, y] of cellsOf(hardDrop(board, piece))) drawCell(x, y, color, 0.25);
      for (const [x, y] of cellsOf(piece)) drawCell(x, y, color);
    } else if (flash) {
      for (const [x, y] of flash.cells) drawCell(x, y, flash.ok ? color : '#c0504d');
    }
    requestAnimationFrame(draw);
  }

  function renderHud(): void {
    if (!card) return;
    const best = optimal.get(card.id) ?? 0;
    $('hud').textContent = `Piece ${card.type} · presses ${presses} · target ${best}`;
  }

  function renderStats(): void {
    const ids = activeIds();
    const seen = ids.filter((id) => deck.cards[id]).length;
    const due = ids.filter((id) => deck.cards[id] && deck.cards[id].due <= deck.round).length;
    $('stats').textContent = `Round ${deck.round} · seen ${seen}/${ids.length} · due now ${due}`;
    const rows = PIECES.map((t) => {
      const mine = placements.filter((p) => p.type === t);
      const m = mine.reduce((acc, p) => acc + mastery(deck.cards[p.id]), 0) / mine.length;
      const lapses = mine.reduce((acc, p) => acc + (deck.cards[p.id]?.lapses ?? 0), 0);
      return `<div class="mastery-row"><label><input type="checkbox" data-piece="${t}" ${enabledPieces.has(t) ? 'checked' : ''}> ${t}</label>`
        + `<div class="bar"><div style="width:${Math.round(m * 100)}%;background:${PIECE_COLORS[t]}"></div></div>`
        + `<span class="muted">${lapses} misses</span></div>`;
    });
    $('mastery').innerHTML = rows.join('');
    $('mastery').querySelectorAll<HTMLInputElement>('input[data-piece]').forEach((el) => {
      el.onchange = () => {
        const t = el.dataset.piece as PieceType;
        if (el.checked) enabledPieces.add(t); else enabledPieces.delete(t);
        if (!enabledPieces.size) { enabledPieces = new Set(PIECES); }
        nextCard();
      };
    });
  }

  // ---- settings ----

  function bindNumber(id: string, key: 'das' | 'arr' | 'easyMs' | 'goodMs'): void {
    const el = $<HTMLInputElement>(id);
    el.value = String(settings[key]);
    el.onchange = () => {
      const v = Math.max(0, Number(el.value) || 0);
      settings[key] = v;
      kb.handling = settings;
      saveSettings(settings);
    };
  }
  bindNumber('das', 'das');
  bindNumber('arr', 'arr');
  bindNumber('easyMs', 'easyMs');
  bindNumber('goodMs', 'goodMs');

  const flipEl = $<HTMLInputElement>('allow180');
  flipEl.checked = settings.allow180;
  flipEl.onchange = () => {
    settings.allow180 = flipEl.checked;
    optimal = optimalTable(settings.allow180);
    saveSettings(settings);
    renderHud();
  };

  function renderBindings(): void {
    const wrap = $('bindings');
    wrap.innerHTML = '';
    for (const a of ACTIONS) {
      const row = document.createElement('div');
      row.className = 'binding-row';
      const label = document.createElement('span');
      label.textContent = ACTION_LABELS[a];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = keyLabel(settings.bindings[a]);
      btn.onclick = () => {
        btn.textContent = 'press a key…';
        kb.enabled = false;
        const grab = (e: KeyboardEvent) => {
          e.preventDefault();
          window.removeEventListener('keydown', grab, true);
          if (e.code !== 'Escape') {
            for (const other of ACTIONS) if (settings.bindings[other] === e.code) settings.bindings[other] = '';
            settings.bindings[a] = e.code;
            saveSettings(settings);
          }
          kb.enabled = true;
          btn.blur();
          renderBindings();
        };
        window.addEventListener('keydown', grab, true);
      };
      row.append(label, btn);
      wrap.append(row);
    }
  }
  renderBindings();

  const resetBtn = $<HTMLButtonElement>('resetProgress');
  let armed = false;
  resetBtn.onclick = () => {
    if (!armed) {
      armed = true;
      resetBtn.textContent = 'Click again to erase progress';
      setTimeout(() => { armed = false; resetBtn.textContent = 'Reset progress'; }, 3000);
      return;
    }
    deck = newDeck();
    saveDeck(DECK_KEY, deck);
    armed = false;
    resetBtn.textContent = 'Reset progress';
    nextCard();
  };

  // Buttons keep focus after a click, and Space would then press them.
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).tagName === 'BUTTON') (e.target as HTMLElement).blur();
  });

  kb.attach();
  nextCard();
  requestAnimationFrame(draw);
}
