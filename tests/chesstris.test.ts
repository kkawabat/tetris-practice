import { cellsAt, cellsKey, emptyBoard, FULL_ROW, Mino, placements, Pose, fits, spawnAt, turnPiece } from '../src/bot/core';
import {
  Game, isLegal, Move, newGame, pending, pieceAt, pieceFor, resolveTurn, Side, stackHeight, toBoard,
} from '../src/chesstris/game';

const fullExcept = (...open: number[]) => Array.from({ length: 10 }, (_, x) => (open.includes(x) ? '' : 'g'));

/** A seed whose first piece is the one a test needs. */
const seedFor = (m: Mino) => { let s = 1; while (pieceAt(s, 0) !== m) s++; return s; };

/** A legal move that clears `lines` (default: none, lying as low as possible). */
function moveFor(g: Game, side: Side, lines = 0): Move {
  const { mino } = pieceFor(g, side, false);
  const b = toBoard(g.players[side].grid);
  const options = placements(b, mino).filter((p) => p.spin === 'none').map((p) => {
    const rows = new Map<number, number>();
    for (const [x, y] of cellsAt(mino, p.rot, p.x, p.y)) rows.set(y, (rows.get(y) ?? b[y]) | (1 << x));
    return { p, top: Math.max(...rows.keys()), lines: [...rows.values()].filter((r) => r === FULL_ROW).length };
  }).filter((o) => o.lines === lines).sort((a, c) => a.top - c.top);
  const { rot, x, y, spin } = options[0].p;
  return { hold: false, rot, x, y, spin };
}

/** Side 0 has an I and a quad ready; side 1 has whatever `grid` says. */
function quadReady(grid: string[][] = []): Game {
  const g = newGame(seedFor('i'), 100);
  // A leftover block up top, so the quad isn't also a perfect clear.
  g.players[0].grid = [...Array.from({ length: 4 }, () => fullExcept(9)), fullExcept(1, 2, 3, 4, 5, 6, 7, 8, 9)];
  g.players[1].grid = grid;
  return g;
}

describe('piece sequence', () => {
  it('deals whole bags and depends only on the seed', () => {
    for (let bag = 0; bag < 5; bag++) {
      expect(new Set(Array.from({ length: 7 }, (_, i) => pieceAt(42, bag * 7 + i))).size).toBe(7);
    }
    const run = (s: number) => Array.from({ length: 28 }, (_, i) => pieceAt(s, i)).join('');
    expect(run(42)).toBe(run(42));
    expect(run(42)).not.toBe(run(43));
  });
});

describe('player movement', () => {
  it('reaches exactly the placements the bot rules allow', () => {
    const b = emptyBoard();
    b[0] = FULL_ROW & ~2; b[1] = FULL_ROW & ~7; b[2] = 1;
    for (const m of ['t', 's', 'i', 'l'] as Mino[]) {
      const start: Pose = { rot: 0, ...spawnAt(b, m)! };
      const seen = new Set<string>();
      const rest = new Set<string>();
      const todo = [start];
      while (todo.length) {
        const p = todo.pop()!;
        const k = `${p.rot},${p.x},${p.y}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const dx of [-1, 1]) if (fits(b, m, p.rot, p.x + dx, p.y)) todo.push({ ...p, x: p.x + dx });
        let y = p.y;
        while (fits(b, m, p.rot, p.x, y - 1)) y--;
        if (y === p.y) rest.add(cellsKey(cellsAt(m, p.rot, p.x, y)));
        todo.push({ ...p, y });
        for (const t of [1, 2, 3] as const) { const q = turnPiece(b, m, p, t); if (q) todo.push(q); }
      }
      expect([...rest].sort()).toEqual([...new Set(placements(b, m).map((p) => cellsKey(cellsAt(m, p.rot, p.x, p.y))))].sort());
    }
  });
});

describe('a turn', () => {
  it('moves both players on by one piece', () => {
    const g = newGame(7, 100);
    const n = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]);
    expect(n.turn).toBe(1);
    expect(n.players.map((p) => p.index)).toEqual([1, 1]);
    expect(g.players[0].grid).toEqual([]); // the old state is untouched
  });

  it('holding into an empty slot uses up the next piece', () => {
    const g = newGame(7, 100);
    expect(pieceFor(g, 0, true)).toEqual({ mino: pieceAt(7, 1), hold: pieceAt(7, 0), index: 1 });
    const m = placements(emptyBoard(), pieceAt(7, 1))[0];
    const n = resolveTurn(g, [{ hold: true, rot: m.rot, x: m.x, y: m.y, spin: 'none' }, moveFor(g, 1)]);
    expect(n.players[0]).toMatchObject({ hold: pieceAt(7, 0), index: 2 });
  });

  it('rejects floating and out-of-bounds moves', () => {
    const g = newGame(7, 100);
    const ok = moveFor(g, 0);
    expect(isLegal(g, 0, ok)).toBe(true);
    expect(isLegal(g, 0, { ...ok, y: ok.y + 5 })).toBe(false);
    expect(isLegal(g, 0, { ...ok, x: 40 })).toBe(false);
  });
});

describe('garbage', () => {
  it('shows for one turn, then enters if the player clears nothing', () => {
    let g = quadReady();
    g = resolveTurn(g, [moveFor(g, 0, 4), moveFor(g, 1)]);
    expect(g.players[0].last).toMatchObject({ lines: 4, sent: 4 });
    expect(pending(g.players[1])).toBe(4);
    expect(g.players[1].last!.garbage).toBe(0);

    g = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]);
    expect(g.players[1].last!.garbage).toBe(4);
    expect(pending(g.players[1])).toBe(0);
    const rows = g.players[1].grid.slice(0, 4);
    expect(new Set(rows.map((r) => r.indexOf(''))).size).toBe(1); // one shared hole
    // The highlight follows the piece up.
    for (const [x, y] of g.players[1].last!.cells) expect(g.players[1].grid[y][x]).toBe(g.players[1].last!.mino);
  });

  it('is held back by a clear and cancelled by attack', () => {
    const g = quadReady([...Array.from({ length: 4 }, () => fullExcept(9)), fullExcept(1, 2, 3, 4, 5, 6, 7, 8, 9)]);
    g.players[1].incoming = [{ lines: 6, hole: 2 }];
    const n = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1, 4)]);
    expect(n.players[1].last!.garbage).toBe(0);
    expect(pending(n.players[1])).toBe(2);
    expect(pending(n.players[0])).toBe(0);
  });

  it('equal attacks on the same turn cancel out', () => {
    const g = quadReady();
    g.players[1].grid = g.players[0].grid;
    const n = resolveTurn(g, [moveFor(g, 0, 4), moveFor(g, 1, 4)]);
    expect(n.players.map(pending)).toEqual([0, 0]);
    expect(n.players.map((p) => p.sent)).toEqual([4, 4]);
  });

  it('enters at most eight rows a turn', () => {
    const g = newGame(7, 100);
    g.players[0].incoming = [{ lines: 5, hole: 1 }, { lines: 6, hole: 4 }];
    const n = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]);
    expect(n.players[0].last!.garbage).toBe(8);
    expect(n.players[0].incoming).toEqual([{ lines: 3, hole: 4 }]);
  });
});

describe('winning', () => {
  it('goes to the player who does not top out', () => {
    const g = newGame(7, 100);
    g.players[1].grid = Array.from({ length: 19 }, (_, y) => fullExcept(y % 2));
    g.players[1].incoming = [{ lines: 8, hole: 0 }];
    const n = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]);
    expect(n.result).toEqual({ winner: 0, reason: 'topout' });
  });

  it('is decided on attack at the turn limit, then on the lower stack', () => {
    const attackWin = { ...quadReady(), turnLimit: 1 };
    expect(resolveTurn(attackWin, [moveFor(attackWin, 0, 4), moveFor(attackWin, 1)]).result)
      .toEqual({ winner: 0, reason: 'attack' });

    const g = newGame(7, 1);
    g.players[0].grid = Array.from({ length: 6 }, () => fullExcept(0, 5));
    const n = resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]);
    expect(stackHeight(n.players[1])).toBeLessThan(stackHeight(n.players[0]));
    expect(n.result).toEqual({ winner: 1, reason: 'height' });
    const even = newGame(7, 1);
    expect(resolveTurn(even, [moveFor(even, 0), moveFor(even, 1)]).result).toEqual({ winner: null, reason: 'height' });
  });

  it('never ends on turns when the limit is off', () => {
    const g = { ...newGame(7, 0), turn: 5000 };
    expect(resolveTurn(g, [moveFor(g, 0), moveFor(g, 1)]).result).toBeNull();
  });
});
