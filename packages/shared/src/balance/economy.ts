import type { Side } from '../types';
import type { StructureType } from '../entityTypes';

/** Bounty class of a destroyed DEF structure (TECH_PLAN §6.2). */
export type StructureBountyClass = 'wall' | 'tower' | 'gate' | 'none';

/** Economy (TECH_PLAN §5.8, §6.2). Gold is an integer; per-HP costs accumulate fractionally. */
export const ECONOMY = {
  startBudget: { ATT: 800, DEF: 1200 } satisfies Record<Side, number>,
  /** Gold per second. */
  passiveIncome: { ATT: 10, DEF: 3 } satisfies Record<Side, number>,
  /** Bounty per enemy unit killed (troll × `trollBountyMult`). */
  unitKillBounty: { ATT: 4, DEF: 4 } satisfies Record<Side, number>,
  trollBountyMult: 5,
  heroKillBounty: { ATT: 60, DEF: 60 } satisfies Record<Side, number>,
  /** ATT bounty per destroyed DEF structure, by class. */
  structureBounty: { wall: 15, tower: 40, gate: 60, none: 0 } satisfies Record<
    StructureBountyClass,
    number
  >,
  /** DEF earns `gold` for every `every` ATT units killed (replaces the wave repel bounty). */
  defKillBounty: { every: 8, gold: 25 },
  /** Repair: gold per HP and HP per second as a fraction of maxHp. */
  repairCostPerHp: 0.08,
  repairRateFrac: 0.1,
  /** An enemy hit pauses a running repair for this long (s). */
  repairPauseOnHit: 2,
  /** Core repair (§6.2). */
  coreRepairCostPerHp: 0.25,
  coreRepairHpPerSec: 60,
  /** Rebuild of destroyed map segments: gold and seconds. */
  rebuildWall: { cost: 100, seconds: 5 },
  rebuildGate: { cost: 250, seconds: 8 },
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
};
