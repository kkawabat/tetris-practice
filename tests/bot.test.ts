import {
  attack, cellsAt, emptyBoard, FULL_ROW, place, placements, search,
} from '../src/bot/core';

const rows = (...masks: number[]) => {
  const b = emptyBoard();
  masks.forEach((m, y) => { b[y] = m; });
  return b;
};
const except = (...xs: number[]) => xs.reduce((m, x) => m & ~(1 << x), FULL_ROW);

describe('placement bot', () => {
  it('finds every resting spot on an empty board', () => {
    // Distinct cell sets: T 34, I 17, O 9.
    expect(placements(emptyBoard(), 't')).toHaveLength(34);
    expect(placements(emptyBoard(), 'i')).toHaveLength(17);
    expect(placements(emptyBoard(), 'o')).toHaveLength(9);
  });

  it('spots a T-spin double and scores it as a full spin', () => {
    // Row 0 open at x=1; row 1 open at x=0..2; an overhang over x=0 on row 2.
    const b = rows(except(1), except(0, 1, 2), 1 << 0);
    const tsd = placements(b, 't').find((p) => p.spin === 'full' && place(b, p).lines === 2);
    expect(tsd).toBeDefined();
    expect(cellsAt('t', tsd!.rot, tsd!.x, tsd!.y).some(([x, y]) => x === 1 && y === 0)).toBe(true);
    expect(attack(2, 'full', false, { b2b: 0, combo: -1 }).sent).toBe(4);
  });

  it('adds back-to-back and combo the way TETR.IO does', () => {
    expect(attack(4, 'none', false, { b2b: 0, combo: -1 }).sent).toBe(4);
    expect(attack(4, 'none', false, { b2b: 1, combo: -1 }).sent).toBe(5);
    expect(attack(2, 'none', false, { b2b: 0, combo: 1 }).sent).toBe(1); // 1 * 1.5, rounded down
    expect(attack(1, 'none', true, { b2b: 0, combo: -1 }).sent).toBe(5);
  });

  it('charges surge from B2B x4, not before', () => {
    // b2b counts hard clears: the first starts the chain, so x4 is the fifth.
    expect(attack(1, 'none', false, { b2b: 4, combo: -1 })).toEqual({ sent: 0, next: { b2b: 0, combo: 0 } });
    expect(attack(1, 'none', false, { b2b: 5, combo: -1 }).sent).toBe(4);
    expect(attack(1, 'none', false, { b2b: 7, combo: -1 }).sent).toBe(6);
  });

  it('a perfect clear keeps the back-to-back chain', () => {
    expect(attack(1, 'none', true, { b2b: 6, combo: -1 })).toEqual({ sent: 6, next: { b2b: 7, combo: 0 } });
    expect(attack(4, 'none', true, { b2b: 1, combo: -1 }).next.b2b).toBe(2);
  });

  it('scores a T wedged in with only two corners filled as a mini', () => {
    const b = rows(except(4, 5), except(4, 5, 6), 1 << 4);
    const minis = placements(b, 't').filter((p) => p.spin === 'mini' && place(b, p).lines === 1);
    expect(minis).not.toHaveLength(0);
  });

  it('takes the T-spin double when it is right there', () => {
    const b = rows(except(1), except(0, 1, 2), 1 << 0);
    const r = search({ board: b, current: 't', hold: null, next: ['o'], chain: { b2b: 0, combo: -1 } }, 1);
    expect(r.best!.steps[0].placement.spin).toBe('full');
    expect(r.best!.steps[0].lines).toBe(2);
  });

  it('can grade a forced first move against the best one', () => {
    const b = emptyBoard();
    const r = search({ board: b, current: 'i', hold: null, next: ['o', 't'] , chain: { b2b: 0, combo: -1 } }, 2, {
      forced: { cells: '0,1,2,3', usedHold: false },
    });
    expect(r.forced).not.toBeNull();
    expect(r.best!.score).toBeGreaterThanOrEqual(r.forced!.score);
  });
});
