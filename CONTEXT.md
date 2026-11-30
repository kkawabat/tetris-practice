# Tetris Practice

Single-player drills for block-stacking technique, each scheduled by spaced
repetition. A static site: Vite + TypeScript, no framework, no server. Deployed
to GitHub Pages on push to `main` and served at
games.kankawabata.com/tetris-practice/ (the `kkawabat.github.io` custom domain).
Linked from the portfolio as an external card (`url` in
`portfolio/apps/new_main/projects_config.py`).

## Layout

- `src/engine.ts` — board, pieces, collision, rotation. Pure, no DOM.
  Rotation follows the common SRS convention so practice transfers to other
  games; the 180° kick table is our own. The look (palette, layout) is ours.
- `src/finesse.ts` — every landing spot on an empty board (162) and a BFS
  solver for the fewest presses. DAS-to-wall is one press.
- `src/scheduler.ts` — Anki-style scheduling counted in rounds, not days.
  Generic over card ids so every drill shares it.
- `src/input.ts` — keyboard with DAS/ARR; counts presses for grading.
- `src/FinesseTrainer.ts` + `finesse.html` — the finesse drill page.
- `src/replay/sim.ts` — reads TETR.IO replays (.ttrm/.ttr) and re-simulates
  them with the MIT Triangle.js engine (`@haelp/teto`), which reproduces
  TETR.IO frame for frame (checked: final boards and attack sent match the
  replay's own stats). Replays hold only key presses and incoming garbage.
- `src/bot/core.ts` — placement bot on TETR.IO rules (SRS+ kicks incl. 180,
  all-mini+ spins, league attack table): movegen, heuristic eval, beam search
  with hold over 1-5 previews. Runs in `src/bot/worker.ts`.
- `src/ReplayAnalyzer.ts` + `replay.html` — replay page: scrub a round,
  bot suggestion per piece, whole-round grading, and the garbage ghost (play
  the round from the start or any piece with the same pieces and the
  opponent's garbage at the original frames, on a fresh engine).
- `index.html` — landing page listing the drills.

Progress and settings live in `localStorage` only.

## Multiplayer later

If a drill ever needs other players, use GameWork (kkawabat/gamework) as a
library: WebRTC between browsers, so this stays a static site. Its signaling
server (Cloud Run) and TURN relay already run, and signaling accepts sockets
from `games.kankawabata.com` and `kkawabat.github.io` origins, which this site
already is. The only build input would be the public `SIGNALING_SERVER_URL`.
No GCP credentials belong in this repo.

## Commands

`npm run dev` · `npm test` · `npm run build` (output in `dist/`)
