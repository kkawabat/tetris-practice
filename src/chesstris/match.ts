// Who you are playing. Both kinds of match look the same to the page: it hands
// over your moves and hears back every move, yours included, in one stream.

import { Session, WebRTCNetworkEngine } from 'gamework/src/index';
import type { EntityHandle, Role } from 'gamework/src/index';
import { cellsAt, placements, search } from '../bot/core';
import type { SearchResult } from '../bot/core';
import type { SearchRequest } from '../bot/worker';
import { Game, Move, pieceAt, pieceFor, Side, toBoard, upcoming } from './game';

export interface MatchEvents {
  start(seed: number, turnLimit: number, side: Side): void;
  move(side: Side, turn: number, move: Move): void;
  resign(side: Side): void;
  rematch(side: Side): void;
  status(text: string): void;
  /** The opponent is unreachable and the match cannot go on. */
  lost(): void;
  /** Nothing heard from the opponent's browser for a while (or it is back). */
  quiet(isQuiet: boolean): void;
}

export interface Match {
  play(turn: number, move: Move): void;
  resign(): void;
  rematch(): void;
  /** Called at the start of each turn. */
  turnStarted(g: Game): void;
  leave(): void;
}

const newSeed = () => crypto.getRandomValues(new Int32Array(1))[0];

// --- Against the bot --------------------------------------------------------

/**
 * How many upcoming pieces the bot plans with. In test games between
 * neighbouring levels, the higher one won every time.
 */
export const BOT_LEVELS = {
  easy: { name: 'Easy', previews: 0 },
  medium: { name: 'Medium', previews: 1 },
  hard: { name: 'Hard', previews: 2 },
  expert: { name: 'Expert', previews: 4 },
} as const;
export type BotLevel = keyof typeof BOT_LEVELS;

export class BotMatch implements Match {
  private worker = new Worker(new URL('../bot/worker.ts', import.meta.url), { type: 'module' });
  private asked = 0;
  private game: Game | null = null;

  constructor(private events: MatchEvents, private turnLimit: number, private level: BotLevel) {
    this.worker.onmessage = (e: MessageEvent<{ id: number; result: SearchResult }>) => {
      if (e.data.id !== this.asked || !this.game) return;
      this.events.move(1, this.game.turn, this.choose(this.game, e.data.result));
    };
    events.start(newSeed(), turnLimit, 0);
  }

  turnStarted(g: Game): void {
    this.game = g;
    const me = g.players[1];
    const request: SearchRequest = {
      id: ++this.asked,
      previews: BOT_LEVELS[this.level].previews,
      sit: {
        board: toBoard(me.grid), current: pieceAt(g.seed, me.index), hold: me.hold, next: upcoming(g, me.index), chain: me.chain,
      },
    };
    this.worker.postMessage(request);
  }

  private choose(g: Game, r: SearchResult): Move {
    const step = r.best?.steps[0];
    if (step) {
      const { rot, x, y, spin } = step.placement;
      return { hold: step.usedHold, rot, x, y, spin };
    }
    // Nothing survives the search: place as low as possible and go down playing.
    const { mino } = pieceFor(g, 1, false);
    const top = (p: { rot: Move['rot']; x: number; y: number }) => Math.max(...cellsAt(mino, p.rot, p.x, p.y).map((c) => c[1]));
    const [low] = placements(toBoard(g.players[1].grid), mino).sort((a, b) => top(a) - top(b));
    return { hold: false, rot: low.rot, x: low.x, y: low.y, spin: low.spin };
  }

  play(turn: number, move: Move): void { this.events.move(0, turn, move); }
  resign(): void { this.asked++; this.events.resign(0); }
  rematch(): void { this.asked++; this.events.start(newSeed(), this.turnLimit, 0); }
  leave(): void { this.worker.terminate(); }
}

// --- Online -----------------------------------------------------------------

declare const __SIGNALING_SERVER_URL__: string;
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const SIGNALING_URL = __SIGNALING_SERVER_URL__ || (isLocal ? 'ws://localhost:8080' : '');
/** False on a deployed page built without a signaling server address. */
export const onlineAvailable = SIGNALING_URL !== '';

type Wire =
  | { t: 'start'; game: number; seed: number; turnLimit: number }
  | { t: 'move'; game: number; turn: number; move: Move }
  | { t: 'resign'; game: number }
  | { t: 'rematch'; game: number }
  | { t: 'ping'; game: number };

const PING_MS = 5_000;
/** With no clock, silence is only worth a mention: a sleeping phone may come back. */
const QUIET_MS = 20_000;

// Both boards are open, as in chess, and nothing is random after the seed, so
// one channel both players read and write is all the wiring there is.
const PLAYER: Role = { name: 'player', reads: ['game'], writes: ['game'] };

export class OnlineMatch implements Match {
  private net: WebRTCNetworkEngine;
  private session: Session;
  private me: EntityHandle | null = null;
  private side: Side = 0;
  private game = 0;
  private started = false;
  private over = false;
  private wantRematch = new Set<Side>();
  private watch = 0;
  private lastHeard = 0;
  private lastPing = 0;
  private quiet = false;

  constructor(private events: MatchEvents, private turnLimit: number) {
    const deviceId = `player_${crypto.getRandomValues(new Uint32Array(2)).join('')}`;
    this.net = new WebRTCNetworkEngine(
      // Default STUN; the signaling server adds TURN credentials per room.
      { signalingServerUrl: SIGNALING_URL, iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
      { ordered: true },
      deviceId,
    );
    this.session = new Session(this.net, {
      mode: { connectivity: 'mesh', authority: 'arbitrated' },
      deviceId,
      roles: [PLAYER],
      entities: [{ role: 'player' }],
      maxEntities: { player: 2 },
    });
    this.session.onRegistry(() => this.onRegistry());
    this.session.onPeerJoined(() => events.status('Opponent found, connecting…'));
    this.session.onPeerFailed(() => {
      if (this.started) this.drop();
      else events.status('Could not connect to the other player. If you are both on mobile data, try Wi-Fi.');
    });
  }

  /** Open a room; resolves to its code. */
  async host(): Promise<string> {
    await this.session.initialize();
    return this.session.host();
  }

  async join(code: string): Promise<void> {
    await this.session.initialize();
    await this.session.join(code);
  }

  private onRegistry(): void {
    const players = this.session.entitiesOfRole('player');
    const mine = this.session.localEntityOfRole('player');
    if (mine && !this.me) {
      this.side = players.indexOf(mine) === 0 ? 0 : 1;
      this.me = this.session.actAs(mine.entityId);
      this.me.on('game', (payload, meta) => {
        this.receive(payload as Wire, meta.author === this.me!.id ? this.side : ((1 - this.side) as Side));
      });
    }
    if (players.length < 2 || this.started) return;
    if (!mine) { this.events.status('That game already has two players.'); return; }
    this.started = true;
    // The browsers talk directly from here on, so let go of the signaling server.
    this.session.lock();
    this.lastHeard = Date.now();
    this.watch = window.setInterval(() => this.checkPeer(), 1000);
    if (this.side === 0) this.deal();
  }

  private checkPeer(): void {
    if (!this.connected()) { this.drop(); return; }
    const now = Date.now();
    if (now - this.lastPing >= PING_MS) { this.lastPing = now; this.send({ t: 'ping', game: this.game }); }
    if (!this.quiet && now - this.lastHeard > QUIET_MS) { this.quiet = true; this.events.quiet(true); }
  }

  private connected(): boolean {
    return this.session.entitiesOfRole('player').every((p) => p.entityId === this.me!.id || this.net.isConnected(p.deviceId));
  }

  private drop(): void {
    if (this.over) return;
    this.over = true;
    clearInterval(this.watch);
    this.events.lost();
  }

  /** The host picks the seed for every game. */
  private deal(): void {
    this.send({ t: 'start', game: this.game + 1, seed: newSeed(), turnLimit: this.turnLimit });
  }

  private send(m: Wire): void {
    if (this.over) return;
    if (!this.connected()) { this.drop(); return; }
    this.me!.write('game', m);
  }

  private receive(m: Wire, from: Side): void {
    if (from !== this.side) {
      this.lastHeard = Date.now();
      if (this.quiet) { this.quiet = false; this.events.quiet(false); }
    }
    if (m.t === 'ping') return;
    if (m.t === 'start') {
      if (from !== 0) return;
      this.game = m.game;
      this.wantRematch.clear();
      this.events.start(m.seed, m.turnLimit, this.side);
      return;
    }
    if (m.game !== this.game) return;
    if (m.t === 'move') this.events.move(from, m.turn, m.move);
    else if (m.t === 'resign') this.events.resign(from);
    else {
      this.wantRematch.add(from);
      this.events.rematch(from);
      if (this.side === 0 && this.wantRematch.size === 2) this.deal();
    }
  }

  play(turn: number, move: Move): void { this.send({ t: 'move', game: this.game, turn, move }); }
  resign(): void { this.send({ t: 'resign', game: this.game }); }
  rematch(): void { this.send({ t: 'rematch', game: this.game }); }
  turnStarted(): void { /* the opponent is a person */ }
  leave(): void {
    this.over = true;
    clearInterval(this.watch);
    this.session.destroy();
  }
}
