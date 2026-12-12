/**
 * Fog-filtered state of one player (TECH_PLAN §5.1 `viewFor`, §5.10). This is the only data
 * sent to clients and the only data given to bots.
 */
import type { AbilityId } from '../balance/abilities';
import type { WaveTemplate } from '../commands';
import type {
  BuildingType,
  HeroClass,
  ProjectileType,
  StructureType,
  UnitType,
} from '../entityTypes';
import type { RouteId } from '../maps/types';
import type { Vec2 } from '../math';
import type { EntityId, Layer, Phase, PlayerIdx, Side } from '../types';

export type ViewKind = 'Unit' | 'Hero' | 'Structure' | 'Projectile' | 'AreaEffect';
export type AreaEffectKind = 'fireRain' | 'oil' | 'arrowRain' | 'meteor' | 'charge';
export type ViewEntityType = UnitType | StructureType | ProjectileType | AreaEffectKind | HeroClass;

/** `ViewEntity.flags` bits. */
export const ViewFlag = {
  /** Stale last-known state of a revealed structure (out of vision now). */
  LAST_KNOWN: 1 << 0,
  /** Destroyed map structure (passable rubble). */
  RUBBLE: 1 << 1,
  /** Gate opened. */
  OPEN: 1 << 2,
  /** Stunned / disabled (Freeze Wall, ice rune). */
  STUNNED: 1 << 3,
  /** Invisible (own sniper in forest stealth, own invisible hero). */
  INVISIBLE: 1 << 4,
  /** Underground (ATT own units, DEF only once the tunnel is detected). */
  UNDERGROUND: 1 << 5,
  /** Hero controlled by its AI (commander mode). */
  HERO_AI: 1 << 6,
  /** Repair or rebuild running. */
  REPAIRING: 1 << 7,
} as const;

/** `ViewEntity.state` codes. Structures carry their damage stage (0..2) instead. */
export const UnitState = {
  IDLE: 0,
  MOVING: 1,
  ATTACKING: 2,
  HOLD: 3,
  CLIMBING: 4,
  /** Waiting for a goal field (M1). */
  WAITING_PATH: 5,
  /** The last order ended `blocked` (M8). */
  BLOCKED: 6,
  /** Fight order, engaged with an enemy (K8). */
  FIGHTING: 7,
} as const;

/** `ViewEntity.ord.kind` codes: the current order of an own unit (K8). */
export const OrderCode = {
  MOVE: 1,
  FIGHT: 2,
  ATTACK: 3,
  PATROL: 4,
  GUARD: 5,
} as const;

export interface HeroViewExtra {
  /** Vertical speed (m/s). */
  vy: number;
  pitch: number;
  /** Seconds left per ability slot (Q, E, R). */
  abilityCooldowns: number[];
}

export interface ViewEntity {
  id: EntityId;
  kind: ViewKind;
  type: ViewEntityType;
  side: Side;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  layer: Layer;
  state: number;
  flags: number;
  hero?: HeroViewExtra;
  /** v1.1 construction site: build progress 0..1 (absent once finished). */
  build?: number;
  /** Own units with an order: its kind (`OrderCode`), id, queue length (O3) and the target id (combat target, or the Attack / Guard target; 0 = none, K8). */
  ord?: { kind: number; id: number; queued: number; target: number };
}

/** One queued purchase of the viewer's side, in FIFO order (v1.1 §3.3). */
export interface QueueItemView {
  /** Production building / reinforcement gate, 0 = default spawn. */
  buildingId: EntityId | 0;
  unitType: UnitType;
  /** Production progress 0..1 (0 until the head item is paid). */
  progress: number;
}

export interface BannerView {
  waveId: number;
  route: RouteId;
  x: number;
  z: number;
}

export interface TunnelInfoView {
  head: Vec2;
  open: boolean;
  /**
   * The round's whole tunnel polyline, ATT only (its own dig plan). Never sent to DEF: the exit
   * is secret. Not in the binary snapshot.
   */
  path?: readonly Vec2[];
}

export interface OwnWaveView {
  id: number;
  route: RouteId;
  unitIds: EntityId[];
  paused: boolean;
}

/** The viewer's own hero (hero-mode HUD, respawn timer; TECH_PLAN §7.1, §11.5). */
export interface OwnHeroView {
  /** Entity id of the live hero, 0 while dead. */
  id: EntityId | 0;
  heroClass: HeroClass;
  alive: boolean;
  /** Seconds until respawn (0 when alive). */
  respawnIn: number;
  /** Player-controlled (hero mode). */
  heroMode: boolean;
  /** Seconds left of the "returning to command" bar, 0 = none. */
  exitIn: number;
  /** Seconds until hero mode may be toggled again. */
  toggleIn: number;
  deaths: number;
  /** Last processed input seq. */
  ack: number;
}

export interface PlayerView {
  tick: number;
  phase: Phase;
  /** Seconds left in the current phase. */
  phaseTimeLeft: number;
  /** 1-based round number. */
  round: number;
  score: [number, number];
  you: PlayerIdx;
  side: Side;
  sides: Record<PlayerIdx, Side>;
  gold: number;
  /** Passive income (gold/s). */
  income: number;
  spentFraction: number;
  /** Opponent spent quarter 0..3 ("0–25 %" … "75–100 %"). */
  enemySpentQuarter: 0 | 1 | 2 | 3;
  ready: [boolean, boolean];
  /** Own pick; the enemy pick is null until COUNTDOWN (TECH_PLAN §5.11). */
  heroPicks: { own: HeroClass | null; enemy: HeroClass | null };
  /** Null until the player has picked a class. */
  ownHero: OwnHeroView | null;
  overtimeUsed: boolean;
  /** Visible entities only (TECH_PLAN §5.10). */
  entities: ViewEntity[];
  /** Visibility grid of the viewer's side (1 = visible), `fogDim × fogDim`. */
  fog: Uint8Array;
  fogDim: number;
  /** Wave banners (DEF only). */
  banners: BannerView[];
  /** ATT always once dug; DEF only once detected. */
  tunnel: TunnelInfoView | null;
  /** ATT only (empty for DEF). */
  waves: OwnWaveView[];
  templates: (WaveTemplate | null)[];
  /** ATT only: loadout and seconds until each ability is ready; wave send cooldown left. */
  abilities: { loadout: AbilityId[]; readyIn: Record<AbilityId, number> } | null;
  waveCooldown: number;
  /** Own purchase queue in FIFO order (v1.1 §3.3). */
  queue: QueueItemView[];
  /** Own finished building types (tech state, v1.1 §4), in `BUILDING_TYPES` order. */
  tech: BuildingType[];
}

/**
 * One hero input frame (TECH_PLAN §7.1, §8.2). `moveZ` = forward, `moveX` = right (−1..1, relative
 * to `yaw`); `yaw` 0 = +Z, forward = (sin yaw, cos yaw); `pitch` > 0 looks up. The server always
 * applies `dt` = 1/60 s.
 */
export interface HeroInput {
  seq: number;
  /** Frame duration (s). */
  dt: number;
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  /** Bitmask of HeroButton. */
  buttons: number;
}

export const HeroButton = {
  JUMP: 1 << 0,
  SPRINT: 1 << 1,
  DODGE: 1 << 2,
  LMB: 1 << 3,
  RMB: 1 << 4,
  Q: 1 << 5,
  E: 1 << 6,
  R: 1 << 7,
} as const;
