import type { AbilityId } from './abilities';
import type { BuildingType, BuiltStructureType, UnitType, UpgradeId } from '../entityTypes';
import type { Side } from '../types';
import { Zone } from '../maps/types';

/** Something a production building unlocks (v1.1 §4). */
export type TechItem = UnitType | BuiltStructureType | AbilityId | UpgradeId | 'barricade';

/** Economy and production buildings (v1.1 §3.2, §4). */
export interface BuildingDef {
  side: Side;
  /** 'economy' buildings earn gold; 'production' buildings unlock tech. */
  role: 'economy' | 'production';
  cost: number;
  /** Seconds as a construction site when placed in BATTLE (PREP is instant). */
  buildSeconds: number;
  hp: number;
  footprint: readonly [number, number];
  height: number;
  /** Gold per second of the first building of this type (`ECONOMY.econDiminish` per extra). */
  income: number;
  /** Max alive count per side (construction sites count); 0 = no limit. */
  limit: number;
  /** `Zone` bitmask of allowed ground cells. */
  zones: number;
  requires: BuildingType | null;
  unlocks: readonly TechItem[];
  /** Placed for free at round start, not placeable or sellable. */
  start: boolean;
  /** Fixed anchor cell (min-x / min-z corner) of a start building. */
  startCell: { x: number; z: number } | null;
  destructible: boolean;
}

/** Where ATT production and economy buildings stand: the camp and the build belt around the forest. */
const ATT_BASE = Zone.ATT_BASE | Zone.ATT_BELT;
const DEF_PROD = Zone.COURTYARD | Zone.CORE;

const b = {
  income: 0,
  limit: 0,
  height: 5,
  requires: null,
  unlocks: [],
  start: false,
  startCell: null,
  destructible: true,
} satisfies Partial<BuildingDef>;

const econ = (
  side: Side,
  cost: number,
  buildSeconds: number,
  hp: number,
  income: number,
  limit: number,
  zones: number,
): BuildingDef => ({
  ...b,
  side,
  role: 'economy',
  cost,
  buildSeconds,
  hp,
  footprint: [4, 4],
  income,
  limit,
  zones,
});

const prod = (
  side: Side,
  cost: number,
  buildSeconds: number,
  hp: number,
  size: 4 | 6,
  requires: BuildingType | null,
  unlocks: readonly TechItem[],
): BuildingDef => ({
  ...b,
  side,
  role: 'production',
  cost,
  buildSeconds,
  hp,
  footprint: [size, size],
  height: size === 6 ? 7 : 5,
  zones: side === 'ATT' ? ATT_BASE : DEF_PROD,
  requires,
  unlocks,
});

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  // ---- economy (§3.2) ----
  supplyCamp: econ('ATT', 240, 0, 900, 6, 6, ATT_BASE),
  lumberCamp: econ('ATT', 320, 0, 700, 10, 4, Zone.ATT_FORWARD | Zone.FOREST | Zone.ATT_BELT),
  treasury: econ('DEF', 540, 0, 1200, 4, 3, Zone.COURTYARD),
  market: econ('DEF', 420, 0, 700, 6, 2, Zone.FOREGATE),
  // ---- attacker production (§4.1) ----
  warCamp: {
    ...prod('ATT', 0, 0, 5000, 6, null, ['swordsman']),
    start: true,
    startCell: { x: 237, z: 125 },
    destructible: false,
  },
  armory: prod('ATT', 150, 0, 1000, 4, null, ['shieldbearer']),
  archeryRange: prod('ATT', 160, 0, 900, 4, null, ['archer', 'sniper']),
  siegeWorkshop: prod('ATT', 250, 0, 1400, 6, 'armory', ['ram', 'catapult', 'pontooner']),
  sappersLodge: prod('ATT', 200, 0, 900, 4, 'armory', ['sapper']),
  shrine: prod('ATT', 250, 0, 1000, 4, 'archeryRange', ['fireRain', 'freezeWall', 'summonTroll']),
  // ---- defender production (§4.2) ----
  guardhouse: {
    ...prod('DEF', 0, 0, 2000, 4, null, ['footman', 'arrowTower', 'spikes', 'woodWall']),
    start: true,
    startCell: { x: 103, z: 119 },
  },
  barracks: prod('DEF', 160, 0, 1200, 4, null, ['crossbowman', 'reinforcementGate']),
  chapel: prod('DEF', 150, 0, 900, 4, 'barracks', ['priest']),
  forge: prod('DEF', 200, 0, 1400, 4, null, [
    'stoneWall',
    'ballista',
    'gate',
    'reinforce',
    'burningOil',
  ]),
  mageTower: prod('DEF', 220, 0, 1000, 4, 'forge', ['magicTower', 'iceRune']),
  listeningStation: prod('DEF', 120, 0, 800, 4, null, ['listeningPost', 'trapdoor']),
  // ---- hero buildings (DECISIONS 2026-12-09): the most expensive building; recruits the hero ----
  championTent: { ...prod('ATT', 1000, 0, 1500, 4, null, []), limit: 1 },
  heroHall: { ...prod('DEF', 1000, 0, 1800, 4, null, []), limit: 1 },
  // ---- defender masons' hut (DECISIONS 2026-12-12): trains workers that repair structures ----
  masonHut: { ...prod('DEF', 250, 0, 900, 4, null, []), limit: 2 },
  // ---- attacker lookout (DECISIONS 2026-12-08): scouting now that ATT has no free vision ----
  watchTower: {
    ...b,
    side: 'ATT',
    role: 'production',
    cost: 120,
    buildSeconds: 0,
    hp: 500,
    footprint: [2, 2],
    height: 7,
    limit: 8,
    zones: Zone.ATT_BASE | Zone.ATT_BELT | Zone.ATT_FORWARD | Zone.FOREST,
  },
};

/**
 * Defender workers (DECISIONS 2026-12-12). A masons' hut keeps `perHut` workers alive; each
 * replacement is trained `trainSeconds` after the last one and costs `cost` gold. Workers walk to
 * the most damaged defender structure (no other worker on it), repair it at `repairFracPerSec` of
 * its maxHp and pay the usual gold per HP. The repair cap and the pause after a hit still apply.
 */
export const WORKERS = {
  perHut: 3,
  cost: 60,
  trainSeconds: 15,
  /** Repair speed per worker (fraction of maxHp per second). The core uses `ECONOMY.coreRepairHpPerSec`. */
  repairFracPerSec: 0.025,
  /** A worker works on a structure within this distance (m) of its footprint. */
  reachDist: 2.5,
  /** While walking, the worker re-plans its path this often (s). */
  repathSeconds: 2,
} as const;

/** ATT watch tower (DECISIONS 2026-12-08): sight radius and arrow fire. */
export const WATCH_TOWER = {
  /** Vision radius (m), larger than a unit's 18 m. */
  sight: 32,
  /** Shoots DEF units and heroes it sees within this range (m). */
  range: 22,
  damage: 14,
  interval: 1.2,
} as const;

/** Attacker camp protection (v1.1 §5.3). */
export const CAMP = {
  /** Damage multiplier for ATT buildings in Z_ATT_BASE hit by DEF units and heroes. */
  baseDamageMult: 0.4,
  /** Camp watch: every finished base-zone ATT building (and the War Camp) shoots DEF units. */
  watchRange: 18,
  watchDamage: 12,
  watchInterval: 1.2,
  /** "Camp under attack" alarm at most once per this many seconds. */
  alarmCooldown: 10,
} as const;
