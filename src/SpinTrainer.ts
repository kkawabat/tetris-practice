// All-spin trainer page: one card per generated spin slot. Get the piece into
// the outlined slot (it only fits by rotating in), then hard drop to lock.
// Misses, extra presses and slow solves come back sooner.

import {
  cellsKey, cellsOf, hardDrop, Piece, PieceType, rotate, shift, shiftToWall, spawnPiece,
} from './engine';
import { Action, Keyboard } from './input';
import { drawFrame, PIECE_COLORS, sizeCanvas } from './render';
import { DeckState, Grade, loadDeck, mastery, newDeck, pickNext, review, saveDeck } from './scheduler';
import {
  bindNumber, blurButtonsOnClick, loadSettings, renderBindings, saveSettings, Settings, wireResetButton,
} from './settings';
import {
  boardFrom, generatePuzzles, GENERATOR_VERSION, isImmobile, solveSpin, SPIN_MOVE_LABELS, SPIN_PIECES, SpinPuzzle,
} from './spins';

const DECK_KEY = `tetris-practice:spins:v${GENERATOR_VERSION}:deck`;
export const PUZZLES_PER_PIECE = 12;

export function gradeSpin(
  solved: boolean, presses: number, optimal: number, ms: number, s: Pick<Settings, 'spinEasyMs' | 'spinGoodMs'>, restarted: boolean,
): Grade {
  if (!solved) return 'again';
  if (restarted || presses > optimal) return 'hard';
  if (ms <= s.spinEasyMs) return 'easy';
  if (ms <= s.spinGoodMs) return 'good';
  return 'hard';
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function startSpinTrainer(): void {
  const settings = loadSettings();
  let deck: DeckState = loadDeck(DECK_KEY);
  const puzzles = generatePuzzles(PUZZLES_PER_PIECE);
  const byId = new Map(puzzles.map((p) => [p.id, p]));
  const optimalCache = new Map<string, number>();
  const optimal = (p: SpinPuzzle) => {
    const k = `${p.id}|${settings.allow180}`;
    if (!optimalCache.has(k)) optimalCache.set(k, solveSpin(p, settings.allow180)?.length ?? 0);
    return optimalCache.get(k)!;
  };
  let enabledPieces = new Set<PieceType>(SPIN_PIECES);

  const canvas = $<HTMLCanvasElement>('board');
  const ctx = canvas.getContext('2d')!;
  sizeCanvas(canvas);

  let card: SpinPuzzle;
  let board = boardFrom([]);
  let piece: Piece;
  let presses = 0;
  let spawnedAt = 0;
  let restarted = false;
  /** Set after a miss: the same drill comes back, and the retry isn't graded again. */
  let retrying = false;
  let lastId: string | undefined;

  const activeIds = () => puzzles.filter((p) => enabledPieces.has(p.type)).map((p) => p.id);

  function nextCard(): void {
    const id = pickNext(deck, activeIds(), Math.random, lastId);
    card = byId.get(id)!;
    lastId = id;
    board = boardFrom(card.filled);
    restarted = false;
    retrying = false;
    $('solution').textContent = '';
    resetPiece();
    renderStats();
  }

  function resetPiece(): void {
    piece = spawnPiece(card.type);
    presses = 0;
    spawnedAt = performance.now();
    kb.releaseAll();
    renderHud();
  }

  const kb = new Keyboard(
    {
      shift: (dir) => {
        const q = shift(board, piece, dir);
        if (q) piece = q;
        return !!q;
      },
      shiftToWall: (dir) => { piece = shiftToWall(board, piece, dir); },
      pressed: (a: Action) => {
        if (a === 'flip' && !settings.allow180) return;
        presses++;
        renderHud();
      },
      action: (a) => {
        if (a === 'cw' || a === 'ccw' || (a === 'flip' && settings.allow180)) {
          const q = rotate(board, piece, a === 'cw' ? 1 : a === 'ccw' ? -1 : 2);
          if (q) piece = q;
        } else if (a === 'soft') {
          piece = hardDrop(board, piece);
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
    const final = hardDrop(board, piece);
    const cells = cellsOf(final);
    // Only a piece that can't slide out got there by spinning.
    const solved = cellsKey(cells) === cellsKey(card.cells) && isImmobile(board, final);
    const best = optimal(card);
    const ms = performance.now() - spawnedAt;
    const grade = gradeSpin(solved, presses, best, ms, settings, restarted);
    const verdict = !solved ? 'Not in the slot' : presses > best ? `Spun in, ${presses} presses (best ${best})` : `Clean spin, ${presses}/${best}`;
    const secs = `${(ms / 1000).toFixed(2)}s`;

    if (retrying) {
      // Already graded on the first miss: a retry only decides whether to move on.
      if (grade === 'again') {
        $('result').innerHTML = `<span class="grade grade-again">retry</span> ${verdict} · ${secs} · try again`;
        resetPiece();
      } else {
        $('result').innerHTML = `<span class="grade grade-good">fixed</span> ${verdict} · ${secs}`;
        nextCard();
      }
      return;
    }

    const after = review(deck, card.id, grade);
    saveDeck(DECK_KEY, deck);
    $('result').innerHTML = `<span class="grade grade-${grade}">${grade}</span> ${verdict} · ${secs} · back in ${after.interval} rounds`;
    if (grade === 'again') {
      // Miss: same puzzle again straight away, with the shortest input shown.
      const sol = solveSpin(card, settings.allow180) ?? [];
      $('solution').textContent = `Shortest: ${sol.map((m) => SPIN_MOVE_LABELS[m]).join('  ')}`;
      retrying = true;
      restarted = false;
      resetPiece();
      renderStats();
    } else {
      nextCard();
    }
  }

  function draw(): void {
    if (card) {
      drawFrame(ctx, {
        board,
        target: card.cells,
        ghost: cellsOf(hardDrop(board, piece)),
        piece: cellsOf(piece),
        color: PIECE_COLORS[card.type],
      });
    }
    requestAnimationFrame(draw);
  }

  function renderHud(): void {
    if (!card) return;
    $('hud').textContent = `Piece ${card.type} · presses ${presses} · target ${optimal(card)}`;
  }

  function renderStats(): void {
    const ids = activeIds();
    const seen = ids.filter((id) => deck.cards[id]).length;
    const due = ids.filter((id) => deck.cards[id] && deck.cards[id].due <= deck.round).length;
    $('stats').textContent = `Round ${deck.round} · seen ${seen}/${ids.length} · due now ${due}`;
    $('mastery').innerHTML = SPIN_PIECES.map((t) => {
      const mine = puzzles.filter((p) => p.type === t);
      const m = mine.reduce((acc, p) => acc + mastery(deck.cards[p.id]), 0) / mine.length;
      const lapses = mine.reduce((acc, p) => acc + (deck.cards[p.id]?.lapses ?? 0), 0);
      return `<div class="mastery-row"><label><input type="checkbox" data-piece="${t}" ${enabledPieces.has(t) ? 'checked' : ''}> ${t}</label>`
        + `<div class="bar"><div style="width:${Math.round(m * 100)}%;background:${PIECE_COLORS[t]}"></div></div>`
        + `<span class="muted">${lapses} misses</span></div>`;
    }).join('');
    $('mastery').querySelectorAll<HTMLInputElement>('input[data-piece]').forEach((el) => {
      el.onchange = () => {
        const t = el.dataset.piece as PieceType;
        if (el.checked) enabledPieces.add(t); else enabledPieces.delete(t);
        if (!enabledPieces.size) enabledPieces = new Set(SPIN_PIECES);
        nextCard();
      };
    });
  }

  bindNumber('das', 'das', settings, kb);
  bindNumber('arr', 'arr', settings, kb);
  bindNumber('easyMs', 'spinEasyMs', settings, kb);
  bindNumber('goodMs', 'spinGoodMs', settings, kb);
  const flipEl = $<HTMLInputElement>('allow180');
  flipEl.checked = settings.allow180;
  flipEl.onchange = () => {
    settings.allow180 = flipEl.checked;
    saveSettings(settings);
    renderHud();
  };
  renderBindings('bindings', settings, kb, ['hold']);
  wireResetButton('resetProgress', () => { deck = newDeck(); saveDeck(DECK_KEY, deck); nextCard(); });
  blurButtonsOnClick();

  kb.attach();
  nextCard();
  requestAnimationFrame(draw);
}
