import {
  cellsOf, emptyBoard, fits, PIECES, rotate, spawnPiece, SHAPES,
} from '../src/engine';
import {
  allPlacements, placementsFor, solveFinesse, optimalTable,
} from '../src/finesse';
import {
  newDeck, NEW_SHARE, pickNext, review, RELEARN_GAP,
} from '../src/scheduler';

describe('engine', () => {
  it('every piece has four cells in every state', () => {
    for (const t of PIECES) for (const s of SHAPES[t]) expect(s).toHaveLength(4);
  });

  it('spawns every piece where it fits', () => {
    const b = emptyBoard();
    for (const t of PIECES) expect(fits(b, spawnPiece(t))).toBe(true);
  });

  it('kicks a T off the left wall when rotating', () => {
    const b = emptyBoard();
    // Upright T (right-facing) hugging the left wall: turning it flat needs
    // the kick one column right.
    const p = { type: 'T' as const, x: -1, y: 5, rot: 1 as const };
    expect(fits(b, p)).toBe(true);
    const q = rotate(b, p, 1);
    expect(q).not.toBeNull();
    expect(cellsOf(q!).every(([x]) => x >= 0)).toBe(true);
  });
});

describe('finesse', () => {
  it('counts the distinct placements on an empty board', () => {
    const counts = Object.fromEntries(PIECES.map((t) => [t, placementsFor(t).length]));
    expect(counts).toEqual({ I: 17, O: 9, T: 34, S: 17, Z: 17, J: 34, L: 34 });
    expect(allPlacements()).toHaveLength(162);
  });

  it('solves every placement in at most four presses, three with 180', () => {
    const table = optimalTable(false);
    expect(table.size).toBe(162);
    expect(Math.max(...table.values())).toBe(4);
    expect(Math.max(...optimalTable(true).values())).toBe(3);
  });

  it('dropping at spawn costs nothing', () => {
    const spawnSpot = placementsFor('T').find((p) => {
      const sol = solveFinesse(p, false);
      return sol && sol.length === 0;
    });
    expect(spawnSpot).toBeDefined();
  });

  it('180 never makes a placement more expensive', () => {
    const without = optimalTable(false);
    const withFlip = optimalTable(true);
    for (const [id, n] of without) expect(withFlip.get(id)!).toBeLessThanOrEqual(n);
  });

  it('flat I against the left wall is one DAS press', () => {
    const target = placementsFor('I').find((p) => p.piece.rot % 2 === 0 && p.cells.every(([x]) => x <= 3));
    expect(solveFinesse(target!, false)).toEqual(['dasLeft']);
  });
});

describe('scheduler', () => {
  it('brings a failed card back after a short gap', () => {
    const d = newDeck();
    review(d, 'a', 'again');
    expect(d.cards.a.due).toBe(RELEARN_GAP);
  });

  it('spaces cards further apart the more they are passed', () => {
    const d = newDeck();
    const gaps = [];
    for (let i = 0; i < 4; i++) gaps.push(review(d, 'a', 'good').interval);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
  });

  it('mostly picks new cards over due ones, even missed ones', () => {
    const d = newDeck();
    review(d, 'a', 'good'); // due at 8
    review(d, 'b', 'again'); // due at 1 + 3 = 4
    d.round = 5;
    const fresh = () => 0; // under NEW_SHARE: take a new card
    const review_ = () => 0.99; // over NEW_SHARE: take the due card
    expect(pickNext(d, ['a', 'b', 'c'], fresh)).toBe('c');
    expect(pickNext(d, ['a', 'b', 'c'], review_)).toBe('b');
    let newPicks = 0;
    for (let i = 0; i < 1000; i++) if (pickNext(d, ['a', 'b', 'c']) === 'c') newPicks++;
    expect(newPicks / 1000).toBeGreaterThan(NEW_SHARE - 0.08);
  });

  it('once every card is seen: most overdue, else soonest due', () => {
    const d = newDeck();
    review(d, 'a', 'good'); // due at 8
    review(d, 'b', 'again'); // due at 1 + 3 = 4
    d.round = 5;
    expect(pickNext(d, ['a', 'b'])).toBe('b');
    review(d, 'b', 'easy');
    expect(pickNext(d, ['a', 'b'])).toBe('a');
  });

  it('does not repeat the card just shown', () => {
    const d = newDeck();
    review(d, 'a', 'again');
    d.round = 100;
    expect(pickNext(d, ['a', 'b'], Math.random, 'a')).toBe('b');
  });
});
