import { cellsKey, cellsOf, fits, hardDrop, rotate, shift, shiftToWall, spawnPiece, Piece } from '../src/engine';
import { boardFrom, generatePuzzles, isImmobile, solveSpin, SPIN_PIECES, SpinMove, SpinPuzzle } from '../src/spins';
import { gradeSpin } from '../src/SpinTrainer';

const puzzles = generatePuzzles(12);

function replay(p: SpinPuzzle, moves: SpinMove[]): Piece {
  const b = boardFrom(p.filled);
  let cur = spawnPiece(p.type);
  for (const m of moves) {
    const next =
      m === 'left' ? shift(b, cur, -1) : m === 'right' ? shift(b, cur, 1)
      : m === 'dasLeft' ? shiftToWall(b, cur, -1) : m === 'dasRight' ? shiftToWall(b, cur, 1)
      : m === 'soft' ? hardDrop(b, cur)
      : rotate(b, cur, m === 'cw' ? 1 : m === 'ccw' ? -1 : 2);
    expect(next).not.toBeNull();
    cur = next!;
  }
  return cur;
}

describe('all-spin puzzles', () => {
  it('makes twelve per piece, none for O', () => {
    for (const t of SPIN_PIECES) expect(puzzles.filter((p) => p.type === t)).toHaveLength(12);
    expect(puzzles.some((p) => p.type === 'O')).toBe(false);
  });

  it('is deterministic, so saved progress keeps matching', () => {
    expect(generatePuzzles(12).map((p) => p.id)).toEqual(puzzles.map((p) => p.id));
  });

  it('every slot is spin-only and solvable by its own solution', () => {
    for (const p of puzzles) {
      const b = boardFrom(p.filled);
      expect(fits(b, p.target)).toBe(true);
      expect(isImmobile(b, p.target)).toBe(true);
      const sol = solveSpin(p, false)!;
      expect(sol).not.toBeNull();
      expect(['cw', 'ccw', 'flip']).toContain(sol[sol.length - 1]);
      expect(cellsKey(cellsOf(replay(p, sol)))).toBe(cellsKey(p.cells));
    }
  });

  it('no stack row is completely full', () => {
    for (const p of puzzles) {
      const rows = new Map<number, number>();
      for (const i of p.filled) rows.set(Math.floor(i / 10), (rows.get(Math.floor(i / 10)) ?? 0) + 1);
      for (const n of rows.values()) expect(n).toBeLessThan(10);
    }
  });
});

describe('spin grading', () => {
  const s = { spinEasyMs: 2500, spinGoodMs: 5000 };
  it('fails a miss, caps extra presses or a restart at hard, else grades by time', () => {
    expect(gradeSpin(false, 3, 3, 100, s, false)).toBe('again');
    expect(gradeSpin(true, 5, 3, 100, s, false)).toBe('hard');
    expect(gradeSpin(true, 3, 3, 100, s, true)).toBe('hard');
    expect(gradeSpin(true, 3, 3, 1000, s, false)).toBe('easy');
    expect(gradeSpin(true, 3, 3, 4000, s, false)).toBe('good');
    expect(gradeSpin(true, 3, 3, 9000, s, false)).toBe('hard');
  });
});
