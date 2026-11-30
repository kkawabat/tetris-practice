// Handling, grading and key settings shared by every drill, plus the small
// bits of settings UI each drill page reuses.

import { ACTION_LABELS, ACTIONS, Action, Bindings, DEFAULT_BINDINGS, Handling, Keyboard, keyLabel } from './input';

const SETTINGS_KEY = 'tetris-practice:settings';

export interface Settings extends Handling {
  allow180: boolean;
  /** Soft drop factor for the replay ghost (TETR.IO's SDF; 41 = instant). */
  sdf: number;
  /** Finesse: placement time at or under which a clean placement grades "easy"... */
  easyMs: number;
  /** ...and "good"; slower is "hard". */
  goodMs: number;
  /** All-spins: same two thresholds, for a whole spin. */
  spinEasyMs: number;
  spinGoodMs: number;
  bindings: Bindings;
}

export type NumberSetting = 'das' | 'arr' | 'sdf' | 'easyMs' | 'goodMs' | 'spinEasyMs' | 'spinGoodMs';

export const DEFAULT_SETTINGS: Settings = {
  // DAS 9 frames at 60 fps = 150 ms, ARR 0, 180 on: matches Kan's game config.
  das: 150, arr: 0, sdf: 32, allow180: true, easyMs: 900, goodMs: 1800, spinEasyMs: 2500, spinGoodMs: 5000,
  bindings: { ...DEFAULT_BINDINGS },
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...s, bindings: { ...DEFAULT_BINDINGS, ...(s.bindings ?? {}) } };
    }
  } catch { /* fall through */ }
  return { ...DEFAULT_SETTINGS, bindings: { ...DEFAULT_BINDINGS } };
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Wire a number input to a setting. */
export function bindNumber(id: string, key: NumberSetting, settings: Settings, kb: Keyboard): void {
  const el = $<HTMLInputElement>(id);
  if (!el) return;
  el.value = String(settings[key]);
  el.onchange = () => {
    settings[key] = Math.max(0, Number(el.value) || 0);
    kb.handling = settings;
    saveSettings(settings);
  };
}

/** Render the rebindable key list; `skip` hides actions a drill doesn't use. */
export function renderBindings(wrapId: string, settings: Settings, kb: Keyboard, skip: Action[] = []): void {
  const wrap = $(wrapId);
  wrap.innerHTML = '';
  for (const a of ACTIONS) {
    if (skip.includes(a)) continue;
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
        e.stopPropagation();
        window.removeEventListener('keydown', grab, true);
        if (e.code !== 'Escape') {
          for (const other of ACTIONS) if (settings.bindings[other] === e.code) settings.bindings[other] = '';
          settings.bindings[a] = e.code;
          saveSettings(settings);
        }
        kb.enabled = true;
        btn.blur();
        renderBindings(wrapId, settings, kb, skip);
      };
      window.addEventListener('keydown', grab, true);
    };
    row.append(label, btn);
    wrap.append(row);
  }
}

/** Two-click reset button (no browser dialogs). */
export function wireResetButton(id: string, onReset: () => void): void {
  const btn = $<HTMLButtonElement>(id);
  let armed = false;
  btn.onclick = () => {
    if (!armed) {
      armed = true;
      btn.textContent = 'Click again to erase progress';
      setTimeout(() => { armed = false; btn.textContent = 'Reset progress'; }, 3000);
      return;
    }
    armed = false;
    btn.textContent = 'Reset progress';
    onReset();
  };
}

/** Buttons keep focus after a click, and Space would then press them. */
export function blurButtonsOnClick(): void {
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'BUTTON') t.blur();
  });
}
