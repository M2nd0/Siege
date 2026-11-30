/**
 * Client-side copy of the player's view, rebuilt from snapshots (TECH_PLAN §8.3): the
 * interpolation buffer, the fog grid (delta-applied), the explored mask (cells ever seen this
 * round, for the "seen but not visible" shade of §11.3) and the HUD fields.
 */
import {
  applyFogDelta,
  unsnapEntity,
  type Phase,
  type PlayerIdx,
  type Side,
  type Snapshot,
  type ViewEntity,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { InterpolationBuffer } from '../net/interp';

export interface HudInfo {
  phase: Phase;
  phaseTimeLeft: number;
  round: number;
  score: [number, number];
  side: Side;
  gold: number;
  tick: number;
}

export class MatchState {
  readonly interp: InterpolationBuffer;
  fogDim = 0;
  /** 1 = visible now. */
  fog: Uint8Array = new Uint8Array(0);
  /** 1 = seen at some point this round. */
  explored: Uint8Array = new Uint8Array(0);
  fogVersion = 0;
  hud: HudInfo | null = null;
  me: PlayerIdx = 0;
  /** Newest entity states by id. */
  latest = new Map<number, ViewEntity>();
  /** Local time (ms) of the last HP drop per entity (HP bar rule, §11.3). */
  lastDamaged = new Map<number, number>();
  /** Camera hotkey X (§11.4): position of the most recent damage to own assets. */
  lastAttacked: { x: number; z: number } | null = null;
  snapshots = 0;
  private round = 0;

  constructor(tickMs: number) {
    this.interp = new InterpolationBuffer(tickMs);
  }

  get side(): Side {
    return this.hud?.side ?? 'DEF';
  }

  applySnapshot(s: Snapshot, now: number): void {
    this.snapshots++;
    this.me = s.you;
    if (s.round !== this.round) {
      // New round = new world (DECISIONS P3-1): forget the explored area and interpolation.
      this.round = s.round;
      this.explored = new Uint8Array(0);
      this.interp.clear();
      this.lastAttacked = null;
    }
    if (s.fogFull || this.fog.length !== s.fogDim * s.fogDim) {
      this.fog = new Uint8Array(s.fogDim * s.fogDim);
    }
    this.fogDim = s.fogDim;
    if (s.fogFull || s.fogDelta.length > 0) {
      applyFogDelta(this.fog, s.fogDelta);
      this.fogVersion++;
    }
    if (this.explored.length !== this.fog.length) {
      this.explored = new Uint8Array(this.fog.length);
      this.fogVersion++;
    }
    for (let i = 0; i < this.fog.length; i++) if (this.fog[i]) this.explored[i] = 1;
    const ents = s.entities.map(unsnapEntity);
    const next = new Map<number, ViewEntity>();
    for (const e of ents) {
      const prev = this.latest.get(e.id);
      if (prev && e.hp < prev.hp) this.lastDamaged.set(e.id, now);
      next.set(e.id, e);
    }
    for (const id of this.lastDamaged.keys()) if (!next.has(id)) this.lastDamaged.delete(id);
    this.latest = next;
    this.interp.push(s.tick, ents, now);
    this.hud = {
      phase: s.phase,
      phaseTimeLeft: s.phaseTimeLeft / 10,
      round: s.round,
      score: s.score,
      side: s.sides[s.you],
      gold: s.gold,
      tick: s.tick,
    };
  }

  /** Records damage to own structures/core (DEF) or own units (ATT) for the X hotkey. */
  applyEvents(events: readonly SimEvent[]): void {
    for (const ev of events) {
      if (ev.t !== 'damage') continue;
      const e = this.latest.get(ev.id);
      if (!e || e.side !== this.side) continue;
      const own = this.side === 'DEF' ? e.kind === 'Structure' : e.kind === 'Unit';
      if (own) this.lastAttacked = { x: ev.x, z: ev.z };
    }
  }

  /** Own hero position, if alive and in view. */
  ownHero(): ViewEntity | null {
    for (const e of this.latest.values()) if (e.kind === 'Hero' && e.side === this.side) return e;
    return null;
  }

  core(): ViewEntity | null {
    for (const e of this.latest.values()) if (e.type === 'core') return e;
    return null;
  }
}
