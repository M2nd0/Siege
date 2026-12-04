/**
 * Client-side copy of the player's view, rebuilt from snapshots (TECH_PLAN §8.3): the
 * interpolation buffer, the fog grid (delta-applied), the explored mask (cells ever seen this
 * round, for the "seen but not visible" shade of §11.3), the HUD fields, announcements and the
 * round / match results.
 */
import {
  ABILITIES,
  BUILDINGS,
  type BuildingType,
  type UnitType,
  HERO_VIEW,
  UI,
  applyFogDelta,
  unsnapEntity,
  unsnapOwnHero,
  type AbilityId,
  type HeroClass,
  type MatchEndMsg,
  type OwnHeroView,
  type Phase,
  type PlayerIdx,
  type RouteId,
  type Side,
  type Snapshot,
  type ViewEntity,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { InterpolationBuffer } from '../net/interp';
import {
  announceCore,
  announceEvent,
  newAnnouncer,
  type AnnounceOut,
  type AnnouncerCtx,
} from './announcer';

export interface HudInfo {
  phase: Phase;
  phaseTimeLeft: number;
  round: number;
  score: [number, number];
  me: PlayerIdx;
  side: Side;
  sides: Record<PlayerIdx, Side>;
  gold: number;
  income: number;
  /** Own purchase queue, FIFO (v1.1 §3.3). */
  queue: { buildingId: number; unitType: UnitType; progress: number }[];
  /** Own finished building types (tech state, v1.1 §4). */
  tech: BuildingType[];
  /** Own spent fraction 0..1. */
  spentFraction: number;
  enemySpentQuarter: 0 | 1 | 2 | 3;
  ready: [boolean, boolean];
  heroPicks: { own: HeroClass | null; enemy: HeroClass | null };
  overtimeUsed: boolean;
  /** Seconds until the next wave may be sent (ATT). */
  waveCooldown: number;
  banners: { waveId: number; route: RouteId; x: number; z: number }[];
  tunnel: { x: number; z: number; open: boolean; exitWarning: boolean } | null;
  /** ATT loadout with seconds until each ability is ready. */
  abilities: { loadout: AbilityId[]; readyIn: number[] } | null;
  ownHero: OwnHeroView | null;
  waves: { id: number; route: RouteId; paused: boolean; unitIds: number[] }[];
  coreHp: number;
  coreMaxHp: number;
  tick: number;
}

export interface Announcement {
  id: number;
  text: string;
  /** Local time (ms) it was posted. */
  at: number;
  tone: 'info' | 'good' | 'bad';
}

export interface RoundEndInfo {
  round: number;
  winner: PlayerIdx;
  reason: string;
}

const ROUTE_NAMES: Record<RouteId, string> = {
  R1: 'R1 Main Gate',
  R2: 'R2 West Wall',
  R3: 'R3 Tunnel',
};
export const routeName = (r: RouteId): string => ROUTE_NAMES[r];

const ABILITY_NAMES: Record<AbilityId, string> = {
  fireRain: 'Fire Rain',
  freezeWall: 'Freeze Wall',
  summonTroll: 'Summon Troll',
};
export const abilityName = (a: AbilityId): string => ABILITY_NAMES[a];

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
  announcements: Announcement[] = [];
  /** Last-known enemy buildings (minimap), dropped when the spot is seen empty. */
  readonly knownBuildings = new Map<number, { x: number; z: number; type: string }>();
  /** World size (m) for fog-cell lookups; set by the client once the map is loaded. */
  mapSize = 256;
  /** Minimap pings (camp alarm): world position and local time (ms). */
  pings: { x: number; z: number; at: number }[] = [];
  /** Kill feed of the hero HUD (TECH_PLAN §11.5). */
  killFeed: Announcement[] = [];
  /** Type and side of entities seen this round (death events arrive after removal). */
  private seenTypes = new Map<
    number,
    { type: string; side: Side; kind: string; x: number; z: number }
  >();
  /** Once-per-occurrence announcement bookkeeping (TECH_PLAN §14.2). */
  readonly announcer = newAnnouncer();
  /** Called for each §14.2 announcement, to play its cue. */
  onAnnounce: ((a: AnnounceOut) => void) | null = null;
  /** Called when a command is rejected (UI error sound). */
  onError: (() => void) | null = null;
  roundEnd: RoundEndInfo | null = null;
  matchEnd: MatchEndMsg | null = null;
  /** Rounds won per player for the scoreboard (from `round_end`). */
  roundLog: RoundEndInfo[] = [];
  snapshots = 0;
  /** Bumped on every snapshot, event batch or match end (UI refresh). */
  version = 0;
  private round = 0;
  private nextAnn = 1;

  constructor(tickMs: number) {
    this.interp = new InterpolationBuffer(tickMs);
  }

  get side(): Side {
    return this.hud?.side ?? 'DEF';
  }

  applySnapshot(s: Snapshot, now: number): void {
    this.snapshots++;
    this.version++;
    this.me = s.you;
    if (s.round !== this.round) {
      // New round = new world (DECISIONS P3-1): forget the explored area and interpolation.
      this.round = s.round;
      this.explored = new Uint8Array(0);
      this.interp.clear();
      this.lastAttacked = null;
      this.seenTypes.clear();
      this.knownBuildings.clear();
      this.killFeed = [];
      this.announcer.round = s.round;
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
    let core: ViewEntity | null = null;
    for (const e of ents) {
      const prev = this.latest.get(e.id);
      if (prev && e.hp < prev.hp) this.lastDamaged.set(e.id, now);
      next.set(e.id, e);
      if (e.kind === 'Unit' || e.kind === 'Hero')
        this.seenTypes.set(e.id, { type: e.type, side: e.side, kind: e.kind, x: e.x, z: e.z });
      if (e.type === 'core') core = e;
      if (e.kind === 'Structure' && e.side !== this.side && e.type in BUILDINGS)
        this.knownBuildings.set(e.id, { x: e.x, z: e.z, type: e.type });
    }
    // C4-3: an enemy building out of the view whose cell is visible again is gone.
    for (const [id, b] of this.knownBuildings) {
      if (next.has(id)) continue;
      const cell =
        Math.floor(b.z / (this.mapSize / s.fogDim)) * s.fogDim +
        Math.floor(b.x / (this.mapSize / s.fogDim));
      if (this.fog[cell]) this.knownBuildings.delete(id);
    }
    for (const id of this.lastDamaged.keys()) if (!next.has(id)) this.lastDamaged.delete(id);
    this.latest = next;
    this.interp.push(s.tick, ents, now);
    if (s.phase === 'PREP') this.roundEnd = null;
    this.hud = {
      phase: s.phase,
      phaseTimeLeft: s.phaseTimeLeft / 10,
      round: s.round,
      score: s.score,
      me: s.you,
      side: s.sides[s.you],
      sides: s.sides,
      gold: s.gold,
      income: s.income,
      queue: s.queue,
      tech: s.tech,
      spentFraction: s.spentFraction / 255,
      enemySpentQuarter: s.enemySpentQuarter,
      ready: s.ready,
      heroPicks: s.heroPicks,
      overtimeUsed: s.overtimeUsed,
      waveCooldown: s.waveCooldown / 10,
      banners: s.banners.map((b) => ({ ...b, x: b.x / 100, z: b.z / 100 })),
      tunnel: s.tunnel ? { ...s.tunnel, x: s.tunnel.x / 100, z: s.tunnel.z / 100 } : null,
      abilities: s.abilities
        ? { loadout: s.abilities.loadout, readyIn: s.abilities.readyIn.map((d) => d / 10) }
        : null,
      ownHero: s.ownHero ? unsnapOwnHero(s.ownHero, s.heroAck) : null,
      waves: s.waves,
      coreHp: core?.hp ?? 0,
      coreMaxHp: core?.maxHp ?? 1,
      tick: s.tick,
    };
    if (core) this.post(announceCore(this.announcer, core.hp, core.maxHp, s.round), now);
  }

  /** Type, kind and position of an entity seen this round (events arrive after removal). */
  typeOf(id: number): string | undefined {
    return this.latest.get(id)?.type ?? this.seenTypes.get(id)?.type;
  }

  kindOf(id: number): string | undefined {
    return this.latest.get(id)?.kind ?? this.seenTypes.get(id)?.kind;
  }

  posOf(id: number): { x: number; z: number } | undefined {
    const e = this.latest.get(id) ?? this.seenTypes.get(id);
    return e ? { x: e.x, z: e.z } : undefined;
  }

  private announceCtx(): AnnouncerCtx {
    return {
      side: this.side,
      me: this.me,
      typeOf: (id) => this.typeOf(id),
      kindOf: (id) => this.kindOf(id),
      routeName,
    };
  }

  private post(outs: AnnounceOut[], now: number): void {
    for (const a of outs) {
      this.announce(a.text, a.tone, now);
      this.onAnnounce?.(a);
    }
  }

  /** Posts a line to the announcements area (TECH_PLAN §11.4). */
  announce(text: string, tone: Announcement['tone'] = 'info', now = performance.now()): void {
    this.announcements = [
      ...this.announcements.filter((a) => now - a.at < UI.announceSeconds * 1000),
      { id: this.nextAnn++, text, at: now, tone },
    ].slice(-UI.maxAnnouncements);
    this.version++;
  }

  /** Drops expired announcements. */
  prune(now: number): void {
    const live = this.announcements.filter((a) => now - a.at < UI.announceSeconds * 1000);
    const feed = this.killFeed.filter((a) => now - a.at < HERO_VIEW.killFeedSeconds * 1000);
    if (live.length !== this.announcements.length || feed.length !== this.killFeed.length) {
      this.announcements = live;
      this.killFeed = feed;
      this.version++;
    }
  }

  /**
   * Events: damage to own assets for the X hotkey (§11.4), announcements, round results.
   */
  applyEvents(events: readonly SimEvent[], now = performance.now()): void {
    const side = this.side;
    const actx = this.announceCtx();
    for (const ev of events) {
      this.post(announceEvent(this.announcer, ev, actx), now);
      switch (ev.t) {
        case 'camp_alarm':
          if (side === 'ATT')
            this.pings = [
              ...this.pings.filter((p) => now - p.at < 4000),
              { x: ev.x, z: ev.z, at: now },
            ];
          break;
        case 'damage': {
          const e = this.latest.get(ev.id);
          if (!e || e.side !== side) break;
          const own = side === 'DEF' ? e.kind === 'Structure' : e.kind === 'Unit';
          if (own) this.lastAttacked = { x: ev.x, z: ev.z };
          break;
        }
        case 'phase':
          if (ev.phase === 'PREP') this.announce(`Round ${ev.round} — prepare`, 'info', now);
          else if (ev.phase === 'BATTLE') this.announce('Battle!', 'info', now);
          break;
        case 'death': {
          const k = this.seenTypes.get(ev.id);
          if (!k) break;
          const mine = k.side === side;
          const name = k.type.replace(/([A-Z])/g, ' $1').toLowerCase();
          this.killFeed = [
            ...this.killFeed.filter((a) => now - a.at < HERO_VIEW.killFeedSeconds * 1000),
            {
              id: this.nextAnn++,
              text: `${mine ? 'Your' : 'Enemy'} ${name} fell`,
              at: now,
              tone: (mine ? 'bad' : 'good') as Announcement['tone'],
            },
          ].slice(-HERO_VIEW.killFeedMax);
          this.version++;
          break;
        }
        case 'wave_sent':
          if (side === 'ATT')
            this.announce(`Wave sent (${ev.size}) on ${routeName(ev.route)}`, 'info', now);
          break;
        case 'wave_repelled':
          this.announce(
            side === 'DEF' ? 'Wave repelled' : 'Wave lost',
            side === 'DEF' ? 'good' : 'bad',
            now,
          );
          break;
        case 'tunnel_open':
          if (side === 'ATT') this.announce('Tunnel open', 'good', now);
          else if (this.hud?.tunnel) this.announce('The tunnel broke through!', 'bad', now);
          break;
        case 'reinforcements':
          if (side === 'DEF') this.announce(`Reinforcements: ${ev.count} footmen`, 'good', now);
          break;
        case 'ability':
          this.announce(
            side === 'ATT'
              ? `${abilityName(ev.ability)} cast`
              : `Enemy casts ${abilityName(ev.ability)}!`,
            side === 'ATT' ? 'info' : 'bad',
            now,
          );
          break;
        case 'round_end': {
          const info = { round: ev.round, winner: ev.winner, reason: ev.reason };
          this.roundEnd = info;
          this.roundLog = [...this.roundLog.filter((r) => r.round !== ev.round), info];
          this.version++;
          break;
        }
        default:
          break;
      }
    }
  }

  applyMatchEnd(m: MatchEndMsg, now = performance.now()): void {
    this.post(
      announceEvent(
        this.announcer,
        { t: 'match_end', winner: m.winner, reason: 'score' },
        this.announceCtx(),
      ),
      now,
    );
    this.matchEnd = m;
    this.version++;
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

  /** ATT staging group: own idle units that are not in a wave (TECH_PLAN §5.7). */
  stagingUnits(): ViewEntity[] {
    if (this.side !== 'ATT' || !this.hud) return [];
    const inWave = new Set<number>();
    for (const w of this.hud.waves) for (const id of w.unitIds) inWave.add(id);
    const out: ViewEntity[] = [];
    for (const e of this.latest.values()) {
      if (e.kind === 'Unit' && e.side === 'ATT' && !inWave.has(e.id) && e.type !== 'troll')
        out.push(e);
    }
    return out;
  }
}

export const ABILITY_COST = (a: AbilityId): number => ABILITIES[a].cost;
