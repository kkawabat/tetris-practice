// Chess-tris page: lobby, the piece in hand, both boards. The rules live in
// chesstris/game.ts and the opponent in chesstris/match.ts.

import { cellsAt, fits, Mino, Pose, spawnAt, Spin, turnPiece } from './bot/core';
import {
  Game, isLegal, LastMove, Move, newGame, pending, pieceFor, Player, resolveTurn, RULES, Side, stackHeight, toBoard, upcoming,
} from './chesstris/game';
import { BOT_LEVELS, BotLevel, BotMatch, Match, MatchEvents, onlineAvailable, OnlineMatch } from './chesstris/match';
import { InputSink, Keyboard, keyLabel } from './input';
import { drawScene, Outline, pieceColor, sizeSceneCanvas } from './replay/view';
import { bindNumber, blurButtonsOnClick, loadSettings, renderBindings, saveSettings } from './settings';

/** One more than the replay page, so a piece waiting at the top is seen whole. */
const ROWS = 23;
const LEVEL_KEY = 'tetris-practice:chess-tris:bot-level';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const CLEAR_NAMES = ['', 'single', 'double', 'triple', 'quad'];

function describeMove(m: LastMove): string {
  const parts: string[] = [];
  const spin = m.spin === 'none' ? '' : `${m.spin === 'mini' ? 'mini ' : ''}${m.mino.toUpperCase()}-spin`;
  const clear = [spin, CLEAR_NAMES[m.lines]].filter(Boolean).join(' ');
  if (clear) parts.push(clear);
  if (m.perfect) parts.push('perfect clear');
  if (m.sent) parts.push(`attack ${m.sent}`);
  if (m.garbage) parts.push(`took ${m.garbage} garbage`);
  return parts.join(' · ') || 'no clear';
}

export function startChessTris(): void {
  const settings = loadSettings();
  const canvases = { me: $<HTMLCanvasElement>('myBoard'), them: $<HTMLCanvasElement>('theirBoard') };
  for (const c of Object.values(canvases)) sizeSceneCanvas(c, ROWS);

  let match: Match | null = null;
  let online = false;
  let opponent = 'Opponent';
  let game: Game | null = null;
  let me: Side = 0;
  /** Moves committed for the turn in progress. */
  let moves: [Move | null, Move | null] = [null, null];
  let lost = false;
  let quiet = false;
  let detachKeys: (() => void) | null = null;

  // The piece in hand. Nothing about it leaves this page until it is dropped.
  let holding = false;
  let mino: Mino = 't';
  let pose: Pose = { rot: 0, x: 0, y: 0 };
  let spin: Spin = 'none';

  const them = (): Side => (1 - me) as Side;
  const live = () => !!game && !game.result && !lost;
  const canMove = () => live() && !moves[me];
  const board = () => toBoard(game!.players[me].grid);

  function takePiece(hold: boolean): void {
    const next = pieceFor(game!, me, hold).mino;
    const at = spawnAt(board(), next);
    if (!at) return; // the held piece has no room to come in
    holding = hold;
    mino = next;
    pose = { rot: 0, ...at };
    spin = 'none';
    kb.releaseAll();
  }

  function slide(dx: number, dy: number): boolean {
    if (!fits(board(), mino, pose.rot, pose.x + dx, pose.y + dy)) return false;
    pose = { ...pose, x: pose.x + dx, y: pose.y + dy };
    spin = 'none';
    return true;
  }

  const sink: InputSink = {
    shift: (dir) => { const ok = canMove() && slide(dir, 0); draw(); return ok; },
    shiftToWall: (dir) => {
      if (!canMove()) return;
      let moved = false;
      while (slide(dir, 0)) moved = true;
      if (moved) draw();
    },
    pressed: () => {},
    action: (a) => {
      if (!canMove()) return;
      if (a === 'cw' || a === 'ccw' || (a === 'flip' && settings.allow180)) {
        const q = turnPiece(board(), mino, pose, a === 'cw' ? 1 : a === 'ccw' ? 3 : 2);
        if (q) { pose = { rot: q.rot, x: q.x, y: q.y }; spin = q.spin; }
      } else if (a === 'soft') {
        while (slide(0, -1)) { /* to the floor */ }
      } else if (a === 'hold') {
        takePiece(!holding);
      } else if (a === 'restart') {
        takePiece(false);
      } else if (a === 'drop') {
        while (slide(0, -1)) { /* to the floor */ }
        match!.play(game!.turn, { hold: holding, ...pose, spin });
      }
      draw();
    },
  };
  const kb = new Keyboard(sink, settings.bindings, settings);

  // --- Match events ---------------------------------------------------------

  const events: MatchEvents = {
    start: (seed, turnLimit, side) => {
      game = newGame(seed, turnLimit);
      me = side;
      showGame();
      beginTurn();
    },
    move: (side, turn, move) => {
      if (!live() || turn !== game!.turn || moves[side]) return;
      if (!isLegal(game!, side, move)) { stop('The two boards no longer agree, so this game had to stop.'); return; }
      moves[side] = move;
      const [a, b] = moves;
      if (a && b) {
        game = resolveTurn(game!, [a, b]);
        beginTurn();
      } else {
        render();
      }
    },
    resign: (side) => {
      if (!live()) return;
      game = { ...game!, result: { winner: (1 - side) as Side, reason: 'resign' } };
      render();
    },
    rematch: (side) => {
      if (side === me) { $<HTMLButtonElement>('rematchBtn').disabled = true; $('status').textContent = 'Rematch offered. Waiting for your opponent…'; }
      else if (!$<HTMLButtonElement>('rematchBtn').disabled) $('status').textContent = 'Your opponent wants a rematch.';
    },
    status: (text) => { $('message').textContent = text; },
    quiet: (q) => { quiet = q; render(); },
    lost: () => stop('Lost the connection to your opponent.'),
  };

  function stop(text: string): void {
    lost = true;
    render();
    $('status').textContent = text;
  }

  function beginTurn(): void {
    moves = [null, null];
    if (!game!.result) {
      takePiece(false);
      // Sent on its own tick, so a fast answer can't land inside this one.
      setTimeout(() => { if (live()) match?.turnStarted(game!); });
    }
    render();
  }

  // --- Drawing --------------------------------------------------------------

  function outline(cells: [number, number][], m: Mino): Outline {
    return { cells, color: pieceColor(m) };
  }

  function drawPlayer(side: Side): void {
    const g = game!;
    const p = g.players[side];
    const mine = side === me;
    const inHand = mine && canMove();
    const placed = mine ? moves[side] : null;
    const h = pieceFor(g, side, mine && (inHand ? holding : !!placed?.hold));
    const outlines: Outline[] = [];
    if (p.last && !mine) outlines.push({ cells: p.last.cells, color: '#fff' });
    if (placed) outlines.push({ ...outline(cellsAt(h.mino, placed.rot, placed.x, placed.y), h.mino), fill: true });
    const next = upcoming(g, h.index);
    drawScene((mine ? canvases.me : canvases.them).getContext('2d')!, {
      rows: ROWS,
      cells: p.grid,
      falling: inHand ? { mino, cells: cellsAt(mino, pose.rot, pose.x, pose.y) } : null,
      shadow: true,
      hold: h.hold,
      // The opponent's piece in play is public, so it heads their queue.
      next: mine ? next : [h.mino, ...next.slice(0, RULES.previews - 1)],
      pending: pending(p),
      outlines,
      banner: g.result ? (g.result.winner === null ? 'DRAW' : g.result.winner === side ? 'WINS' : undefined) : undefined,
    });
  }

  function draw(): void {
    if (!game) return;
    drawPlayer(me);
    drawPlayer(them());
  }

  function statsLine(p: Player): string {
    const inc = pending(p);
    return `attack ${p.sent} · lines ${p.lines} · height ${stackHeight(p)}${inc ? ` · ${inc} garbage coming` : ''}`;
  }

  function resultText(): string {
    const { winner, reason } = game!.result!;
    if (winner === null) return 'Draw: same attack and same stack height.';
    const won = winner === me;
    const why = {
      topout: won ? 'they topped out' : 'you topped out',
      attack: `${won ? 'you' : 'they'} made more attack by the turn limit`,
      height: `attack was level and ${won ? 'your' : 'their'} stack is lower`,
      resign: won ? 'they resigned' : 'you resigned',
    }[reason];
    return `${won ? 'You win' : 'You lose'}: ${why}.`;
  }

  function render(): void {
    const g = game!;
    draw();
    const mine = g.players[me], theirs = g.players[them()];
    $('turn').textContent = g.turnLimit ? `Turn ${Math.min(g.turn + 1, g.turnLimit)} of ${g.turnLimit}` : `Turn ${g.turn + 1}`;
    $('myStats').textContent = statsLine(mine);
    $('theirStats').textContent = statsLine(theirs);
    $('myLast').textContent = mine.last ? `Last: ${describeMove(mine.last)}` : '';
    $('theirLast').textContent = theirs.last ? `Last: ${describeMove(theirs.last)}` : '';
    const ready = live() && !!moves[them()];
    $('theirState').textContent = !live() ? '' : quiet ? 'not responding' : ready ? 'has moved' : 'thinking…';
    if (g.result) $('status').textContent = resultText();
    else if (live()) {
      $('status').textContent = moves[me] ? `Waiting for the ${opponent.toLowerCase()}…` : ready ? 'Your move. They are waiting.' : 'Your move.';
    }
    document.title = live() && ready ? '● Your move · Chess-tris' : 'Chess-tris';
    $('resignBtn').hidden = !live();
    $('rematchBtn').hidden = !g.result || lost;
  }

  // --- Lobby ----------------------------------------------------------------

  function showGame(): void {
    $('lobby').hidden = true;
    $('game').hidden = false;
    $<HTMLButtonElement>('rematchBtn').disabled = false;
    $('theirName').textContent = opponent;
    detachKeys ??= kb.attach();
  }

  const turnLimit = () => Number($<HTMLSelectElement>('turnLimit').value);

  /** Set up an online match; on failure the lobby is usable again. */
  async function goOnline(connect: (m: OnlineMatch) => Promise<void>): Promise<void> {
    const buttons = Array.from($('lobby').querySelectorAll('button'));
    buttons.forEach((b) => { b.disabled = true; });
    events.status('Connecting…');
    const m = new OnlineMatch(events, turnLimit());
    match = m;
    online = true;
    opponent = 'Opponent';
    try {
      await connect(m);
    } catch (e) {
      m.leave();
      match = null;
      online = false;
      buttons.forEach((b) => { b.disabled = false; });
      events.status(`Could not connect: ${(e as Error).message}`);
    }
  }

  const join = (code: string) => {
    if (!/^[A-Z0-9]{6}$/.test(code)) { events.status('Room codes are six letters or digits.'); return; }
    void goOnline(async (m) => { await m.join(code); events.status('Joined. Connecting to the other player…'); });
  };

  $('hostBtn').onclick = () => void goOnline(async (m) => {
    const code = await m.host();
    const link = `${location.origin}${location.pathname}?room=${code}`;
    $('roomCode').textContent = code;
    $<HTMLInputElement>('roomLink').value = link;
    $('invite').hidden = false;
    events.status('Waiting for the other player…');
    const copy = $<HTMLButtonElement>('copyBtn');
    copy.disabled = false;
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; }
      catch { $<HTMLInputElement>('roomLink').select(); }
    };
  });
  $('joinForm').onsubmit = (e) => { e.preventDefault(); join($<HTMLInputElement>('codeInput').value.trim().toUpperCase()); };
  const levelEl = $<HTMLSelectElement>('botLevel');
  const saved = localStorage.getItem(LEVEL_KEY);
  if (saved && saved in BOT_LEVELS) levelEl.value = saved;
  $('botBtn').onclick = () => {
    const level = levelEl.value as BotLevel;
    localStorage.setItem(LEVEL_KEY, level);
    opponent = `${BOT_LEVELS[level].name} bot`;
    online = false;
    match = new BotMatch(events, turnLimit(), level);
  };

  $('rematchBtn').onclick = () => match!.rematch();
  const resignBtn = $<HTMLButtonElement>('resignBtn');
  let resignArmed = 0;
  resignBtn.onclick = () => {
    if (!resignArmed) {
      resignBtn.textContent = 'Click again to resign';
      resignArmed = window.setTimeout(() => { resignArmed = 0; resignBtn.textContent = 'Resign'; }, 3000);
      return;
    }
    clearTimeout(resignArmed);
    resignArmed = 0;
    resignBtn.textContent = 'Resign';
    match!.resign();
  };
  $('leaveBtn').onclick = () => {
    match?.leave();
    online = false;
    location.href = location.pathname;
  };
  // A reload can't rejoin, so don't let a stray one end a long online game.
  window.addEventListener('beforeunload', (e) => { if (online && live()) { e.preventDefault(); e.returnValue = ''; } });

  // Closing the tab hangs up at once, so the opponent isn't left waiting on ICE.
  window.addEventListener('pagehide', () => match?.leave());

  // --- Controls and settings ------------------------------------------------

  document.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.key!;
      if (a === 'left' || a === 'right') sink.shift(a === 'left' ? -1 : 1);
      else sink.action(a as Parameters<InputSink['action']>[0]);
    };
  });
  bindNumber('das', 'das', settings, kb);
  bindNumber('arr', 'arr', settings, kb);
  const flip = $<HTMLInputElement>('allow180');
  flip.checked = settings.allow180;
  flip.onchange = () => { settings.allow180 = flip.checked; saveSettings(settings); };
  renderBindings('bindings', settings, kb);
  const k = settings.bindings;
  $('keysHint').textContent = `${keyLabel(k.left)} ${keyLabel(k.right)} move, ${keyLabel(k.ccw)} ${keyLabel(k.cw)} rotate, `
    + `${keyLabel(k.flip)} 180, ${keyLabel(k.soft)} to the floor, ${keyLabel(k.hold)} hold, ${keyLabel(k.restart)} take it back to the top, `
    + `${keyLabel(k.drop)} commit.`;
  blurButtonsOnClick();

  if (!onlineAvailable) {
    $('online').hidden = true;
    events.status('Online play is not set up on this copy of the site yet.');
    return;
  }
  const invited = new URLSearchParams(location.search).get('room');
  if (invited) join(invited.trim().toUpperCase());
}
