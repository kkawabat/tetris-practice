// Finesse trainer page: one card per (piece, landing spot), scheduled by
// spaced repetition. Place the piece on the outlined target in the fewest
// presses; misses and slow placements come back sooner.

import {
  Board, cellsKey, cellsOf, emptyBoard, hardDrop, Piece, PieceType, PIECES,
  rotate, shift, shiftToWall, spawnPiece,
} from './engine';
import { allPlacements, MOVE_LABELS, optimalTable, Placement, solveFinesse } from './finesse';
import { Action, Keyboard } from './input';
import { drawFrame, PIECE_COLORS, sizeCanvas } from './render';
import { DeckState, Grade, loadDeck, mastery, newDeck, pickNext, review, saveDeck } from './scheduler';
import {
  bindNumber, blurButtonsOnClick, loadSettings, renderBindings, saveSettings, Settings, wireResetButton,
} from './settings';

const DECK_KEY = 'tetris-practice:finesse:deck';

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
  sizeCanvas(canvas);

  let card: Placement;
  let piece: Piece;
  let presses = 0;
  let spawnedAt = 0;
  let restarted = false;
  /** Set after a miss: the same drill comes back, and the retry isn't graded again. */
  let retrying = false;
  let lastId: string | undefined;

  const activeIds = () => placements.filter((p) => enabledPieces.has(p.type)).map((p) => p.id);

  function nextCard(): void {
    const id = pickNext(deck, activeIds(), Math.random, lastId);
    card = byId.get(id)!;
    lastId = id;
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
        if (a === 'soft') return;
        if (a === 'flip' && !settings.allow180) return;
        presses++;
        renderHud();
      },
      action: (a) => {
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
    const cells = cellsOf(hardDrop(board, piece));
    const ok = cellsKey(cells) === cellsKey(card.cells);
    const best = optimal.get(card.id) ?? 0;
    const ms = performance.now() - spawnedAt;
    const grade = gradeAttempt(ok, presses, best, ms, settings, restarted);
    const verdict = !ok ? 'Wrong spot' : presses > best ? `${presses} presses, best is ${best}` : `Clean, ${presses}/${best}`;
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
      // Miss: same drill again straight away, with the shortest input shown.
      const sol = solveFinesse(card, settings.allow180) ?? [];
      $('solution').textContent = sol.length ? `Shortest: ${sol.map((m) => MOVE_LABELS[m]).join('  ')}` : 'Shortest: just drop';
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
    $('hud').textContent = `Piece ${card.type} · presses ${presses} · target ${optimal.get(card.id) ?? 0}`;
  }

  function renderStats(): void {
    const ids = activeIds();
    const seen = ids.filter((id) => deck.cards[id]).length;
    const due = ids.filter((id) => deck.cards[id] && deck.cards[id].due <= deck.round).length;
    $('stats').textContent = `Round ${deck.round} · seen ${seen}/${ids.length} · due now ${due}`;
    $('mastery').innerHTML = PIECES.map((t) => {
      const mine = placements.filter((p) => p.type === t);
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
        if (!enabledPieces.size) enabledPieces = new Set(PIECES);
        nextCard();
      };
    });
  }

  bindNumber('das', 'das', settings, kb);
  bindNumber('arr', 'arr', settings, kb);
  bindNumber('easyMs', 'easyMs', settings, kb);
  bindNumber('goodMs', 'goodMs', settings, kb);
  const flipEl = $<HTMLInputElement>('allow180');
  flipEl.checked = settings.allow180;
  flipEl.onchange = () => {
    settings.allow180 = flipEl.checked;
    optimal = optimalTable(settings.allow180);
    saveSettings(settings);
    renderHud();
  };
  renderBindings('bindings', settings, kb, ['soft', 'hold']);
  wireResetButton('resetProgress', () => { deck = newDeck(); saveDeck(DECK_KEY, deck); nextCard(); });
  blurButtonsOnClick();

  kb.attach();
  nextCard();
  requestAnimationFrame(draw);
}
