// Runs the placement search off the main thread.

import { search, Situation } from './core';

export interface SearchRequest {
  id: number;
  sit: Situation;
  previews: number;
  forced?: { cells: string; usedHold: boolean };
}

self.onmessage = (e: MessageEvent<SearchRequest>) => {
  const { id, sit, previews, forced } = e.data;
  const result = search(sit, previews, { forced });
  // Keep the payload small: the top few alternatives are all the page shows.
  result.alternatives = result.alternatives.slice(0, 5);
  (self as unknown as Worker).postMessage({ id, result });
};
