// Spaced repetition for practice drills. Like Anki, but the clock is the
// number of rounds played instead of days: a 162-card deck is drilled in one
// sitting, and "show this less often" means "after more other cards".
//
// The deck is generic over card ids, so the finesse and all-spin trainers can
// share it.

export type Grade = 'again' | 'hard' | 'good' | 'easy';

export interface CardState {
  /** Rounds until the card is due again after its last review. */
  interval: number;
  ease: number;
  /** Round number at which the card becomes due. */
  due: number;
  reviews: number;
  lapses: number;
  /** Consecutive non-"again" grades. */
  streak: number;
}

export interface DeckState {
  round: number;
  cards: Record<string, CardState>;
}

export const START_EASE = 2.5;
export const MIN_EASE = 1.3;
/** How soon a failed card comes back, in rounds. */
export const RELEARN_GAP = 3;
/** First interval after a first clean review. */
export const FIRST_GAP: Record<Exclude<Grade, 'again'>, number> = { hard: 4, good: 8, easy: 16 };

export function newDeck(): DeckState {
  return { round: 0, cards: {} };
}

export function review(deck: DeckState, id: string, grade: Grade): CardState {
  const prev = deck.cards[id];
  const now = deck.round;
  let next: CardState;
  if (grade === 'again') {
    next = {
      interval: RELEARN_GAP,
      ease: Math.max(MIN_EASE, (prev?.ease ?? START_EASE) - 0.2),
      due: now + RELEARN_GAP,
      reviews: (prev?.reviews ?? 0) + 1,
      lapses: (prev?.lapses ?? 0) + 1,
      streak: 0,
    };
  } else {
    let ease = prev?.ease ?? START_EASE;
    let interval: number;
    if (!prev || prev.streak === 0) {
      interval = FIRST_GAP[grade];
    } else if (grade === 'hard') {
      interval = prev.interval * 1.2;
      ease -= 0.15;
    } else if (grade === 'good') {
      interval = prev.interval * ease;
    } else {
      interval = prev.interval * ease * 1.3;
      ease += 0.15;
    }
    interval = Math.max(1, Math.round(interval));
    next = {
      interval,
      ease: Math.max(MIN_EASE, ease),
      due: now + interval,
      reviews: (prev?.reviews ?? 0) + 1,
      lapses: prev?.lapses ?? 0,
      streak: (prev?.streak ?? 0) + 1,
    };
  }
  deck.cards[id] = next;
  deck.round = now + 1;
  return next;
}

/**
 * While unseen cards remain, the share of picks that go to them even when
 * reviews (misses included) are due. A miss is already retried on the spot,
 * so new cards come first and reviews are sprinkled in.
 */
export const NEW_SHARE = 0.8;

/**
 * Pick the next card. While unseen cards remain, pick one of them NEW_SHARE
 * of the time and the most overdue due card otherwise; with nothing due, always
 * a new one. Once every card has been seen: the most overdue card, else
 * whichever comes due soonest. `exclude` keeps the same card from showing
 * twice in a row.
 */
export function pickNext(deck: DeckState, ids: readonly string[], rand: () => number = Math.random, exclude?: string): string {
  const pool = ids.length > 1 && exclude ? ids.filter((i) => i !== exclude) : ids;
  let best: string | null = null;
  let bestDue = Infinity;
  const fresh: string[] = [];
  for (const id of pool) {
    const c = deck.cards[id];
    if (!c) { fresh.push(id); continue; }
    if (c.due < bestDue || (c.due === bestDue && rand() < 0.5)) { best = id; bestDue = c.due; }
  }
  const due = best !== null && bestDue <= deck.round;
  if (fresh.length && (!due || rand() < NEW_SHARE)) return fresh[Math.floor(rand() * fresh.length)];
  if (due) return best!;
  return best ?? pool[0];
}

/** Rough mastery 0..1 for a card, for the progress view. */
export function mastery(c: CardState | undefined): number {
  if (!c) return 0;
  if (c.streak === 0) return 0.1;
  return Math.min(1, Math.log2(1 + c.interval) / Math.log2(1 + 128));
}

export function loadDeck(key: string): DeckState {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const d = JSON.parse(raw) as DeckState;
      if (typeof d.round === 'number' && d.cards) return d;
    }
  } catch { /* private mode or corrupt data: start fresh */ }
  return newDeck();
}

export function saveDeck(key: string, deck: DeckState): void {
  try { localStorage.setItem(key, JSON.stringify(deck)); } catch { /* ignore */ }
}
