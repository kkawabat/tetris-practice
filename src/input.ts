// Keyboard handling with DAS (delay before auto-repeat) and ARR (repeat rate).
// Counts presses the way finesse is scored: every keydown of a move or rotate
// key is one press, however long it is held.

export type Action = 'left' | 'right' | 'soft' | 'cw' | 'ccw' | 'flip' | 'drop' | 'hold' | 'restart';

export const ACTIONS: Action[] = ['left', 'right', 'soft', 'cw', 'ccw', 'flip', 'drop', 'hold', 'restart'];

export const ACTION_LABELS: Record<Action, string> = {
  left: 'Move left',
  right: 'Move right',
  soft: 'Soft drop (to floor)',
  cw: 'Rotate clockwise',
  ccw: 'Rotate counter-clockwise',
  flip: 'Rotate 180',
  drop: 'Hard drop',
  hold: 'Hold',
  restart: 'Restart piece',
};

export type Bindings = Record<Action, string>;

// Defaults follow Kan's own game config: arrows to move, up to hard drop,
// A/D to rotate, W for 180, S to hold, F4 to retry.
export const DEFAULT_BINDINGS: Bindings = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  soft: 'ArrowDown',
  cw: 'KeyD',
  ccw: 'KeyA',
  flip: 'KeyW',
  drop: 'ArrowUp',
  hold: 'KeyS',
  restart: 'F4',
};

export interface Handling {
  /** ms a direction is held before it repeats. */
  das: number;
  /** ms between repeats once DAS has charged; 0 = jump straight to the wall. */
  arr: number;
}

export interface InputSink {
  /** Shift by one column; returns false if blocked. */
  shift(dir: -1 | 1): boolean;
  shiftToWall(dir: -1 | 1): void;
  action(a: Exclude<Action, 'left' | 'right'>): void;
  /** Called once per counted press of a move or rotate key. */
  pressed(a: Action): void;
}

export class Keyboard {
  private held: (-1 | 1)[] = [];
  private chargeStart = 0;
  private lastRepeat = 0;
  private raf = 0;
  enabled = true;

  constructor(
    private sink: InputSink,
    public bindings: Bindings,
    public handling: Handling,
  ) {}

  attach(target: Window = window): () => void {
    const down = (e: KeyboardEvent) => this.onDown(e);
    const up = (e: KeyboardEvent) => this.onUp(e);
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    const loop = (t: number) => { this.tick(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
    return () => {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      cancelAnimationFrame(this.raf);
    };
  }

  private actionFor(code: string): Action | null {
    for (const a of Object.keys(this.bindings) as Action[]) if (this.bindings[a] === code) return a;
    return null;
  }

  private onDown(e: KeyboardEvent): void {
    const a = this.actionFor(e.code);
    if (!a) return;
    e.preventDefault();
    if (e.repeat || !this.enabled) return;
    if (a === 'left' || a === 'right') {
      const dir = a === 'left' ? -1 : 1;
      this.held = this.held.filter((d) => d !== dir);
      this.held.push(dir);
      this.sink.pressed(a);
      this.sink.shift(dir);
      this.chargeStart = performance.now();
      this.lastRepeat = 0;
      return;
    }
    if (a !== 'drop' && a !== 'restart' && a !== 'hold') this.sink.pressed(a);
    this.sink.action(a);
  }

  private onUp(e: KeyboardEvent): void {
    const a = this.actionFor(e.code);
    if (a !== 'left' && a !== 'right') return;
    const dir = a === 'left' ? -1 : 1;
    const wasActive = this.held[this.held.length - 1] === dir;
    this.held = this.held.filter((d) => d !== dir);
    // Falling back to the other held direction restarts its charge.
    if (wasActive && this.held.length) { this.chargeStart = performance.now(); this.lastRepeat = 0; }
  }

  /** Forget held keys, e.g. when a new piece spawns. Keeps DAS charge rules simple. */
  releaseAll(): void {
    this.held = [];
  }

  private tick(now: number): void {
    if (!this.enabled || !this.held.length) return;
    const dir = this.held[this.held.length - 1];
    if (now - this.chargeStart < this.handling.das) return;
    if (this.handling.arr <= 0) { this.sink.shiftToWall(dir); return; }
    if (!this.lastRepeat) this.lastRepeat = this.chargeStart + this.handling.das - this.handling.arr;
    while (now - this.lastRepeat >= this.handling.arr) {
      this.lastRepeat += this.handling.arr;
      if (!this.sink.shift(dir)) { this.lastRepeat = now; break; }
    }
  }
}

export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const names: Record<string, string> = {
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space',
    ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
  };
  return names[code] ?? code;
}
