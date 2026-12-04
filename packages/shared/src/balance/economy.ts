import type { Side } from '../types';
import type { StructureType } from '../entityTypes';

/** Bounty class of a destroyed DEF structure (TECH_PLAN §6.2). */
export type StructureBountyClass = 'wall' | 'tower' | 'gate' | 'none';

/** Economy (TECH_PLAN §5.8, §6.2). Gold is an integer; per-HP costs accumulate fractionally. */
export const ECONOMY = {
  startBudget: { ATT: 600, DEF: 900 } satisfies Record<Side, number>,
  /** Gold per second. */
  passiveIncome: { ATT: 2, DEF: 1 } satisfies Record<Side, number>,
  /** Bounty per enemy unit killed (troll × `trollBountyMult`). */
  unitKillBounty: { ATT: 4, DEF: 4 } satisfies Record<Side, number>,
  trollBountyMult: 5,
  heroKillBounty: { ATT: 60, DEF: 60 } satisfies Record<Side, number>,
  /** ATT bounty per destroyed DEF structure, by class. */
  structureBounty: { wall: 15, tower: 40, gate: 60, none: 0 } satisfies Record<
    StructureBountyClass,
    number
  >,
  /** ATT bounty for a destroyed DEF economy building; DEF bounty for any ATT building (v1.1). */
  economyBuildingBounty: 60,
  attBuildingBounty: 40,
  /** The k-th economy building of a type yields `income × econDiminish^(k−1)` (v1.1 §3.2). */
  econDiminish: 0.85,
  /** Purchase queue: max queued units per production building / spawn point (v1.1 §3.3). */
  queueMaxPerBuilding: 10,
  /** Production time of every unit (s), one at a time per building. */
  unitProduceSeconds: 1,
  /** A building placed in BATTLE starts at this HP fraction and grows to 100 % (v1.1 §3.4). */
  constructionStartHpFrac: 0.25,
  /** Selling a building in BATTLE / OVERTIME refunds this fraction (v1.1 §3.4)… */
  battleSellRefund: 0.5,
  /** …unless it took damage within this many seconds. */
  sellBlockedAfterHit: 5,
  /** Footmen cost this much more at the core when the Guardhouse is gone (v1.1 §4.2). */
  guardhouseFallbackCostMult: 1.2,
  /** DEF earns `gold` for every `every` ATT units killed (replaces the wave repel bounty). */
  defKillBounty: { every: 8, gold: 25 },
  /** Repair: gold per HP and HP per second as a fraction of maxHp. */
  repairCostPerHp: 0.08,
  repairRateFrac: 0.1,
  /** Repair is blocked while the structure took enemy damage within this many seconds. */
  repairPauseOnHit: 10,
  /** Gates and walls repair only up to this fraction of maxHp in BATTLE/OVERTIME (v1.1 §6). */
  battleRepairCapFrac: 0.6,
  /** Repair cost multipliers on `repairCostPerHp` (v1.1 §6). */
  gateRepairCostMult: 3,
  wallRepairCostMult: 1.5,
  /** Barricade in the gap of a destroyed main / inner gate (v1.1 §6): 1 per gap, no repair. */
  barricade: { hp: 1200, cost: 200, seconds: 8 },
  /** Core repair (§6.2). */
  coreRepairCostPerHp: 0.25,
  coreRepairHpPerSec: 60,
  /** Rebuild of destroyed outer/inner wall segments: gold and seconds (v1.1 §6). Destroyed main
   * and inner gates are never rebuilt; `rebuild` on their rubble places a barricade instead. */
  rebuildWall: { cost: 250, seconds: 12 },
  /** Rebuild is blocked while an ATT unit is within this distance (m). */
  rebuildBlockRadius: 4,
  /** Selling in PREP refunds this fraction of everything invested. */
  sellRefund: 1,
} as const;

/** Which bounty class a destroyed structure pays (design §6.2: wall, tower, gate). */
export const STRUCTURE_BOUNTY_CLASS: Record<StructureType, StructureBountyClass> = {
  arrowTower: 'tower',
  ballista: 'tower',
  magicTower: 'tower',
  listeningPost: 'tower',
  spikes: 'none',
  burningOil: 'none',
  iceRune: 'none',
  trapdoor: 'none',
  woodWall: 'wall',
  stoneWall: 'wall',
  gate: 'gate',
  reinforcementGate: 'gate',
  ladder: 'none',
  map_wall: 'wall',
  map_wall_weak: 'wall',
  map_gate: 'gate',
  map_inner_wall: 'wall',
  map_inner_gate: 'gate',
  core: 'none',
  barricade: 'wall',
  // v1.1 buildings pay `economyBuildingBounty` / `attBuildingBounty` instead.
  supplyCamp: 'none',
  lumberCamp: 'none',
  treasury: 'none',
  market: 'none',
  warCamp: 'none',
  armory: 'none',
  archeryRange: 'none',
  siegeWorkshop: 'none',
  greatWorkshop: 'none',
  sappersLodge: 'none',
  shrine: 'none',
  guardhouse: 'none',
  barracks: 'none',
  chapel: 'none',
  forge: 'none',
  mageTower: 'none',
  listeningStation: 'none',
};
