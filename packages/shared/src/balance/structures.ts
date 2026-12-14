import type {
  BuiltStructureType,
  ProjectileType,
  StructureType,
  TargetPriority,
  UpgradeId,
} from '../entityTypes';
import { Zone } from '../maps/types';
import { BUILDINGS } from './buildings';
import { ECONOMY } from './economy';
import { PONTOON } from './siege';
import type { BuildingType } from '../entityTypes';

/** Status applied by a hit (magic tower slow + weaken). */
export interface HitEffectDef {
  status: 'slow' | 'weaken' | 'stun' | 'burn';
  value: number;
  seconds: number;
}

/** Trap behaviour (TECH_PLAN §5.5, §6.4). */
export interface TrapStats {
  /** Uses before the trap is removed; 0 = unlimited. */
  charges: number;
  /** Seconds after a trigger before it can trigger again (burning oil reload). */
  rearm: number;
  /** 0 = triggers on entering the footprint; otherwise ground units within this radius. */
  triggerRadius: number;
  /** Instant damage to every enemy in the footprint. */
  damage: number;
  /** Burning area on the ground: dps, seconds, radius. */
  areaDps: number;
  areaSeconds: number;
  areaRadius: number;
  slow: number;
  slowSeconds: number;
  /** Trapdoor: kills infantry; heroes take `heroDamage` and a stun. */
  killsInfantry: boolean;
  heroDamage: number;
  heroStun: number;
  /** Siege machines and the troll neither trigger nor are affected. */
  ignoresHeavy: boolean;
}

export interface UpgradeDef {
  cost: number;
  /** Becomes this structure type (wood → stone). */
  toType: StructureType | null;
  /** Adds this fraction of the base maxHp (gate reinforcement). */
  maxHpBonusFrac: number;
}

/** Per-structure stats (TECH_PLAN §6.4). */
export interface StructureStats {
  hp: number;
  cost: number;
  /** Footprint in cells [width along X, depth along Z] before rotation. */
  footprint: readonly [number, number];
  /** Height (m) used for projectile collision. */
  height: number;
  destructible: boolean;
  /** Blocks nav cells. Traps do not. */
  blocks: boolean;
  /** Units pick it as an aggro target by proximity (towers). Walls, gates and the
   *  core are attacked only when they block the path or are an explicit target. */
  aggroTarget: boolean;
  /** Gate: passable for its own side. */
  gate: boolean;
  damage: number;
  interval: number;
  range: number;
  projectile: ProjectileType | null;
  /** Preferred targets, best first (§5.5 towers). */
  priority: readonly TargetPriority[];
  /** Extra range on the wall-walk (towers +4 m). */
  wallWalkRangeBonus: number;
  /** Statuses applied to the unit hit. */
  hitEffects: readonly HitEffectDef[];
  /** Listening post tunnel detection radius (m), 0 = none. */
  listenRadius: number;
  trap: TrapStats | null;
  upgrades: Partial<Record<UpgradeId, UpgradeDef>>;
  /** Hidden from ATT until revealed (§5.10): always, only when not on Z_WALL, or never. */
  hidden: 'always' | 'offWall' | 'never';
  /**
   * Scales the hp term of the ATT path cost of a blocking cell (§5.3):
   * `1 + (hp / destructibleHpPerCost) × breachCostFactor`. Gates 0.3, everything else 1.0, so
   * units break the gate rather than the wall beside it.
   */
  breachCostFactor: number;
}

const s = {
  cost: 0,
  footprint: [1, 1] as const,
  height: 0,
  destructible: true,
  blocks: true,
  aggroTarget: false,
  gate: false,
  damage: 0,
  interval: 0,
  range: 0,
  projectile: null,
  priority: [],
  wallWalkRangeBonus: 0,
  hitEffects: [],
  listenRadius: 0,
  trap: null,
  upgrades: {},
  hidden: 'never',
  breachCostFactor: 1,
} satisfies Omit<StructureStats, 'hp'>;

const trap: TrapStats = {
  charges: 0,
  rearm: 1,
  triggerRadius: 0,
  damage: 0,
  areaDps: 0,
  areaSeconds: 0,
  areaRadius: 0,
  slow: 0,
  slowSeconds: 0,
  killsInfantry: false,
  heroDamage: 0,
  heroStun: 0,
  ignoresHeavy: false,
};

const tower = { aggroTarget: true, wallWalkRangeBonus: 4, hidden: 'offWall' } as const;

/** Structure stats of the v1.1 buildings, derived from `BUILDINGS`. */
const buildingStats = (t: BuildingType): StructureStats => {
  const d = BUILDINGS[t];
  return {
    ...s,
    hp: d.hp,
    cost: d.cost,
    footprint: d.footprint,
    height: d.height,
    destructible: d.destructible,
  };
};

export const STRUCTURE_STATS: Record<StructureType, StructureStats> = {
  // ---- defender built (§6.4) ----
  arrowTower: {
    ...s,
    hp: 600,
    cost: 150,
    footprint: [3, 3],
    height: 8,
    ...tower,
    damage: 15,
    interval: 1.5,
    range: 28,
    projectile: 'arrow',
    priority: ['hero', 'infantry'],
  },
  ballista: {
    ...s,
    hp: 700,
    cost: 220,
    footprint: [3, 3],
    height: 6,
    ...tower,
    damage: 120,
    interval: 6.0,
    range: 35,
    projectile: 'bolt',
    priority: ['siege', 'troll'],
  },
  magicTower: {
    ...s,
    hp: 500,
    cost: 200,
    footprint: [3, 3],
    height: 8,
    ...tower,
    damage: 10,
    interval: 1.5,
    range: 24,
    projectile: 'magic',
    hitEffects: [
      { status: 'slow', value: 0.4, seconds: 3 },
      { status: 'weaken', value: 0.25, seconds: 3 },
    ],
  },
  listeningPost: {
    ...s,
    hp: 300,
    cost: 100,
    footprint: [2, 2],
    height: 4,
    aggroTarget: true,
    listenRadius: 30,
    hidden: 'always',
  },
  spikes: {
    ...s,
    hp: 1,
    cost: 40,
    footprint: [2, 2],
    blocks: false,
    destructible: false,
    hidden: 'always',
    trap: { ...trap, charges: 4, damage: 40 },
  },
  burningOil: {
    ...s,
    hp: 1,
    cost: 80,
    footprint: [1, 1],
    blocks: false,
    destructible: false,
    hidden: 'always',
    trap: { ...trap, rearm: 20, triggerRadius: 4, areaDps: 60, areaSeconds: 4, areaRadius: 4 },
  },
  iceRune: {
    ...s,
    hp: 1,
    cost: 50,
    footprint: [2, 2],
    blocks: false,
    destructible: false,
    hidden: 'always',
    trap: { ...trap, charges: 6, slow: 0.6, slowSeconds: 4 },
  },
  trapdoor: {
    ...s,
    hp: 1,
    cost: 90,
    footprint: [2, 2],
    blocks: false,
    destructible: false,
    hidden: 'always',
    trap: {
      ...trap,
      charges: 3,
      killsInfantry: true,
      heroDamage: 150,
      heroStun: 1.5,
      ignoresHeavy: true,
    },
  },
  woodWall: {
    ...s,
    hp: 400,
    cost: 30,
    footprint: [2, 1],
    height: 3,
    upgrades: { stone: { cost: 45, toType: 'stoneWall', maxHpBonusFrac: 0 } },
  },
  stoneWall: { ...s, hp: 1000, cost: 70, footprint: [2, 1], height: 4 },
  gate: {
    ...s,
    hp: 2500,
    cost: 150,
    footprint: [4, 1],
    height: 4,
    gate: true,
    breachCostFactor: 0.18,
    upgrades: { reinforce: { cost: 100, toType: null, maxHpBonusFrac: 0.5 } },
  },
  reinforcementGate: {
    ...s,
    hp: 800,
    cost: 200,
    footprint: [4, 4],
    height: 4,
    aggroTarget: true,
    hidden: 'always',
  },
  // ---- map (§6.4) ----
  map_wall: { ...s, hp: 1500, height: 8 },
  map_wall_weak: { ...s, hp: 900, height: 8 },
  // Gate breach factors keep the pre-v1.1 path cost (HP × factor) so units still pick the gate.
  map_gate: { ...s, hp: 8000, height: 8, gate: true, breachCostFactor: 0.1125 },
  map_inner_wall: { ...s, hp: 2000, height: 10 },
  map_inner_gate: { ...s, hp: 5000, height: 10, gate: true, breachCostFactor: 0.15 },
  core: { ...s, hp: 6000, height: 4 },
  // v1.1 §6: fills the gap of a destroyed main / inner gate; footprint = the gate's cells.
  barricade: { ...s, hp: ECONOMY.barricade.hp, cost: ECONOMY.barricade.cost, height: 3 },
  // Pontoon bridge over the moat (PONTOON in balance/siege.ts): walkable, shootable by DEF.
  pontoon: {
    ...s,
    hp: PONTOON.hp,
    height: 1.2,
    blocks: false,
    aggroTarget: true,
  },
  // ---- v1.1 buildings (balance/buildings.ts) ----
  supplyCamp: buildingStats('supplyCamp'),
  lumberCamp: buildingStats('lumberCamp'),
  treasury: buildingStats('treasury'),
  market: buildingStats('market'),
  warCamp: buildingStats('warCamp'),
  armory: buildingStats('armory'),
  archeryRange: buildingStats('archeryRange'),
  siegeWorkshop: buildingStats('siegeWorkshop'),
  sappersLodge: buildingStats('sappersLodge'),
  shrine: buildingStats('shrine'),
  guardhouse: buildingStats('guardhouse'),
  barracks: buildingStats('barracks'),
  chapel: buildingStats('chapel'),
  masonHut: buildingStats('masonHut'),
  forge: buildingStats('forge'),
  mageTower: buildingStats('mageTower'),
  listeningStation: buildingStats('listeningStation'),
  watchTower: buildingStats('watchTower'),
  championTent: buildingStats('championTent'),
  heroHall: buildingStats('heroHall'),
};

/** Visual damage stage thresholds as HP fractions (TECH_PLAN §11.3): 100–66, 66–33, 33–0. */
export const STRUCTURE_STAGE_THRESHOLDS = [2 / 3, 1 / 3] as const;

/** Reinforcement gate `callReinforcements` (TECH_PLAN §6.4). */
export const REINFORCEMENTS = {
  unit: 'footman',
  count: 3,
  cooldown: 45,
  /** Guards spawn this far around their spawn point (m). */
  spawnSpread: 1.5,
} as const;

const GROUND = Zone.FOREGATE | Zone.COURTYARD | Zone.CORE;
const TOWERS = Zone.WALL | GROUND;

/** Build zones each built structure may occupy (TECH_PLAN §5.2), as `Zone` bitmasks. */
export const PLACEMENT_ZONES: Record<BuiltStructureType, number> = {
  arrowTower: TOWERS,
  ballista: TOWERS,
  magicTower: TOWERS,
  listeningPost: TOWERS,
  burningOil: Zone.WALL,
  spikes: GROUND,
  iceRune: GROUND,
  trapdoor: GROUND,
  woodWall: GROUND,
  stoneWall: GROUND,
  gate: GROUND,
  reinforcementGate: Zone.FOREGATE | Zone.COURTYARD,
};
