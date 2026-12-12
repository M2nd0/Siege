/** Commander-layer commands (TECH_PLAN §5.9). Shared by sim, protocol, client and bots. */
import type { AbilityId } from './balance/abilities';
import type {
  AttUnitType,
  DefGuardType,
  HeroClass,
  PlaceableType,
  UnitType,
  UpgradeId,
} from './entityTypes';
import type { RouteId } from './maps/types';
import type { Vec2 } from './math';
import type { EntityId, Phase, Side } from './types';

/** Wave target (TECH_PLAN §5.7). */
export type WaveTarget = 'core' | 'nearest_structure' | { structureId: EntityId };

/** Saved wave template (TECH_PLAN §5.7): max 6 slots per player, kept for the whole match. */
export interface WaveTemplate {
  units: Partial<Record<AttUnitType, number>>;
  route: RouteId;
  target: WaveTarget;
}

/**
 * Unit order kinds (UNIT_CONTROL v1.2 §3). `attackMove` is Fight, `attackTarget` is Attack;
 * the wire names are kept from v4. `hold` toggles the Hold Position stance.
 */
export type OrderKind =
  'move' | 'attackMove' | 'attackTarget' | 'patrol' | 'guard' | 'hold' | 'stop';

/** F5 formation presets: a rank line, a 2-wide column for gates, a box (melee ring, ranged inside). */
export type FormationPreset = 'line' | 'column' | 'box';
export const FORMATION_PRESETS: readonly FormationPreset[] = ['line', 'column', 'box'];

/**
 * F1: the dragged line. Units spread along p0→p1 and face the left side of the drag direction
 * (screen view); `keep` (F4, default on) walks the group slot-to-slot at group speed.
 */
export interface FormationSpec {
  p0: Vec2;
  p1: Vec2;
  preset?: FormationPreset;
  keep?: boolean;
}

/** Stances (O5): fire state and move state, set per group, kept across orders. */
export type FireStance = 'holdFire' | 'returnFire' | 'fireAtWill';
export type MoveStance = 'holdPosition' | 'maneuver' | 'roam';
export const FIRE_STANCES: readonly FireStance[] = ['holdFire', 'returnFire', 'fireAtWill'];
export const MOVE_STANCES: readonly MoveStance[] = ['holdPosition', 'maneuver', 'roam'];

/** Hero-mode wheel options (TECH_PLAN §11.6). */
export const WHEEL_OPTIONS = {
  ATT: [
    'attackMainGate',
    'retreat',
    'attackNearestTower',
    'holdPosition',
    'sendTemplate1',
    'sendTemplate2',
    'sendTemplate3',
    'castAbility1',
    'castAbility2',
  ],
  DEF: [
    'guardsToCore',
    'guardsToMainGate',
    'guardsHold',
    'guardsAttackNearest',
    'buyFootmen',
    'buyCrossbowmen',
    'repairWeakestWall',
    'repairCore',
    'callReinforcements',
  ],
} as const;
export type WheelOption = (typeof WHEEL_OPTIONS)[Side][number];

export type Command =
  | { t: 'pickHero'; heroClass: HeroClass }
  | { t: 'ready' }
  | { t: 'pickAbilities'; a: AbilityId; b: AbilityId }
  | { t: 'buyUnits'; unitType: AttUnitType; count: number; buildingId?: EntityId }
  /** Cancels the newest queued unit at a building (0 = default spawn), v1.1 §3.3. */
  | { t: 'cancelQueued'; buildingId: EntityId | 0; unitType?: UnitType }
  | { t: 'saveTemplate'; slot: number; template: WaveTemplate }
  | {
      t: 'sendWave';
      templateSlot?: number;
      unitIds?: EntityId[];
      route?: RouteId;
      target?: WaveTarget;
    }
  | { t: 'redirectWave'; waveId: number; route: RouteId; target?: WaveTarget }
  | { t: 'cancelWave'; waveId: number }
  | { t: 'castAbility'; ability: AbilityId; point: Vec2; structureId?: EntityId }
  | { t: 'place'; structureType: PlaceableType; cell: Vec2; rot: number }
  | { t: 'sell'; id: EntityId }
  | { t: 'move'; id: EntityId; cell: Vec2; rot: number }
  | { t: 'upgrade'; id: EntityId; upgrade: UpgradeId }
  | { t: 'buyGuard'; guardType: DefGuardType; count: number; spawn: 'core' | EntityId }
  /** Buys one wall archer on a wall segment (2026-12-11); the wall must have none yet. */
  | { t: 'buyWallArcher'; wallId: EntityId }
  | { t: 'repair'; id: EntityId }
  | { t: 'cancelRepair'; id: EntityId }
  | { t: 'rebuild'; id: EntityId }
  | { t: 'callReinforcements'; gateId: EntityId }
  | {
      t: 'order';
      unitIds: EntityId[];
      kind: OrderKind;
      point?: Vec2;
      layer?: 0 | 1;
      /** Attack: the enemy. Guard: the friendly unit to follow. */
      targetId?: EntityId;
      /** O1: append to the unit queues (Shift) instead of replacing them. */
      queue?: boolean;
      /** M7: do not match the speed of the slowest unit. */
      fullSpeed?: boolean;
      /** F1: Move / Fight to a dragged line instead of a point (`point` is then ignored for units). */
      formation?: FormationSpec;
      /** Patrol: further points after `point` (the units' own start spot closes the loop). */
      points?: Vec2[];
    }
  | { t: 'setStance'; unitIds: EntityId[]; fire?: FireStance; move?: MoveStance }
  | { t: 'heroMode'; on: boolean }
  | { t: 'wheel'; option: WheelOption; point?: Vec2 }
  | { t: 'surrenderRound' }
  | { t: 'surrenderMatch' };

export type CommandType = Command['t'];

/** Who may send a command and in which phases (TECH_PLAN §5.9 table). */
export interface CommandRule {
  side: Side | 'both';
  phases: readonly Phase[];
}

const PREP: readonly Phase[] = ['PREP'];
const PLAY: readonly Phase[] = ['PREP', 'BATTLE', 'OVERTIME'];
const LIVE: readonly Phase[] = ['BATTLE', 'OVERTIME'];
/** "any": every phase of a running match (not LOBBY / MATCH_END). */
const ANY: readonly Phase[] = ['PREP', 'COUNTDOWN', 'BATTLE', 'OVERTIME', 'ROUND_END'];

export const COMMAND_RULES: Record<CommandType, CommandRule> = {
  pickHero: { side: 'both', phases: PLAY },
  ready: { side: 'both', phases: PREP },
  pickAbilities: { side: 'ATT', phases: PREP },
  buyUnits: { side: 'ATT', phases: PLAY },
  cancelQueued: { side: 'both', phases: PLAY },
  saveTemplate: { side: 'ATT', phases: ANY },
  sendWave: { side: 'ATT', phases: LIVE },
  redirectWave: { side: 'ATT', phases: LIVE },
  cancelWave: { side: 'ATT', phases: LIVE },
  castAbility: { side: 'ATT', phases: LIVE },
  // v1.1: both sides place buildings; buildings also sell in BATTLE / OVERTIME (50 %).
  place: { side: 'both', phases: PLAY },
  sell: { side: 'both', phases: PLAY },
  move: { side: 'both', phases: PREP },
  upgrade: { side: 'DEF', phases: ['PREP', 'BATTLE'] },
  buyGuard: { side: 'DEF', phases: PLAY },
  buyWallArcher: { side: 'DEF', phases: PLAY },
  repair: { side: 'DEF', phases: PLAY },
  cancelRepair: { side: 'DEF', phases: PLAY },
  rebuild: { side: 'DEF', phases: ['PREP', 'BATTLE'] },
  callReinforcements: { side: 'DEF', phases: LIVE },
  order: { side: 'both', phases: LIVE },
  setStance: { side: 'both', phases: LIVE },
  heroMode: { side: 'both', phases: LIVE },
  wheel: { side: 'both', phases: LIVE },
  surrenderRound: { side: 'both', phases: LIVE },
  surrenderMatch: { side: 'both', phases: ANY },
};
