/**
 * Where the game state comes from (TECH_PLAN §11.2): the WebSocket `NetworkSource` (P9) or
 * the in-browser `LocalSimSource`. Both deliver the same messages.
 */
import type {
  Command,
  CommandResult,
  EquippedPair,
  HeroInput,
  MatchEndMsg,
  Snapshot,
  WaveTemplate,
  WelcomeMsg,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';

export type Unsub = () => void;
export type Welcome = WelcomeMsg;
export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'error';

export interface GameSource {
  connect(): Promise<Welcome>;
  sendCommand(cmd: Command): Promise<CommandResult>;
  sendHeroInputs(inputs: HeroInput[]): void;
  onSnapshot(cb: (s: Snapshot) => void): Unsub;
  onEvents(cb: (e: SimEvent[]) => void): Unsub;
  onMatchEnd(cb: (m: MatchEndMsg) => void): Unsub;
  /** Saved wave templates (welcome, reconnect, after each save). */
  onTemplates(cb: (t: (WaveTemplate | null)[]) => void): Unsub;
  /** Equipped cosmetics of both players (also in the welcome; later updates arrive here). */
  onCosmetics(cb: (p: EquippedPair) => void): Unsub;
  /** Link state; `LocalSimSource` is always open. */
  onStatus(cb: (s: NetStatus) => void): Unsub;
  /** Opponent presence (online only): away = reconnect grace period running (§5.12). */
  onOpponent?(cb: (p: { connected: boolean; graceSeconds: number }) => void): Unsub;
  /** Round-trip time in ms (Tab scoreboard). */
  readonly pingMs: number;
  /** Fatal connection error (online only). */
  readonly errorInfo?: { code: string; message: string } | null;
  close(): void;
  /** Milliseconds per simulation tick as delivered (50, or less with `fast=1`). */
  readonly tickMs: number;
}

/** Tiny typed listener list. */
export class Listeners<T> {
  private cbs = new Set<(v: T) => void>();
  add(cb: (v: T) => void): Unsub {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  }
  emit(v: T): void {
    for (const cb of this.cbs) cb(v);
  }
  clear(): void {
    this.cbs.clear();
  }
}
