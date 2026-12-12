/** Entity type identifiers shared by sim, protocol, client and catalog (TECH_PLAN §5.1, §6). */

export const ATT_UNIT_TYPES = [
  'swordsman',
  'shieldbearer',
  'archer',
  'ram',
  'catapult',
  'sapper',
  'pontooner',
  'sniper',
  'troll',
] as const;
export type AttUnitType = (typeof ATT_UNIT_TYPES)[number];

export const DEF_GUARD_TYPES = ['footman', 'crossbowman', 'priest'] as const;
export type DefGuardType = (typeof DEF_GUARD_TYPES)[number];

/**
 * Defender units bought for one wall segment each (2026-12-11). They are not guards: they stand
 * on the wall, cannot be killed, and die only when their wall segment falls.
 */
export const DEF_WALL_UNIT_TYPES = ['wallArcher'] as const;
export type DefWallUnitType = (typeof DEF_WALL_UNIT_TYPES)[number];

/** Defender workers (2026-12-12): trained by a masons' hut, walk to damaged structures, repair them. */
export const DEF_WORKER_TYPES = ['worker'] as const;
export type DefWorkerType = (typeof DEF_WORKER_TYPES)[number];

export type UnitType = AttUnitType | DefGuardType | DefWallUnitType | DefWorkerType;
export const UNIT_TYPES: readonly UnitType[] = [
  ...ATT_UNIT_TYPES,
  ...DEF_GUARD_TYPES,
  ...DEF_WALL_UNIT_TYPES,
  ...DEF_WORKER_TYPES,
];

/** Structures the defender can build (TECH_PLAN §6.4). */
export const BUILT_STRUCTURE_TYPES = [
  'arrowTower',
  'ballista',
  'magicTower',
  'listeningPost',
  'spikes',
  'burningOil',
  'iceRune',
  'trapdoor',
  'woodWall',
  'stoneWall',
  'gate',
  'reinforcementGate',
] as const;
export type BuiltStructureType = (typeof BUILT_STRUCTURE_TYPES)[number];

/** Structures that are part of the map (TECH_PLAN §5.2). */
export const MAP_STRUCTURE_TYPES = [
  'map_wall',
  'map_wall_weak',
  'map_gate',
  'map_inner_wall',
  'map_inner_gate',
  'core',
] as const;
export type MapStructureType = (typeof MAP_STRUCTURE_TYPES)[number];

/** Attacker-owned structures. */
export type AttStructureType = 'pontoon';

/** Barricade in the gap of a destroyed main / inner gate (v1.1 §6). */
export type BarricadeType = 'barricade';

/** Economy buildings (v1.1 §3.2): gold income, count limit, diminishing returns. */
export const ECONOMY_BUILDING_TYPES = ['supplyCamp', 'lumberCamp', 'treasury', 'market'] as const;
export type EconomyBuildingType = (typeof ECONOMY_BUILDING_TYPES)[number];

/** Production buildings (v1.1 §4): unlock units, structures and abilities. */
export const PRODUCTION_BUILDING_TYPES = [
  'warCamp',
  'armory',
  'archeryRange',
  'siegeWorkshop',
  'sappersLodge',
  'shrine',
  'guardhouse',
  'barracks',
  'chapel',
  'forge',
  'mageTower',
  'listeningStation',
  // ATT lookout (2026-12-08): vision and arrows anywhere in and around the forest.
  'watchTower',
  // Hero buildings (2026-12-09): recruit the side's one hero.
  'championTent',
  'heroHall',
  // Defender masons' hut (2026-12-12): trains workers that repair damaged structures.
  'masonHut',
] as const;
export type ProductionBuildingType = (typeof PRODUCTION_BUILDING_TYPES)[number];

/** Buildings of both sides (economy + production, v1.1). */
export const BUILDING_TYPES = [...ECONOMY_BUILDING_TYPES, ...PRODUCTION_BUILDING_TYPES] as const;
export type BuildingType = EconomyBuildingType | ProductionBuildingType;

const BUILDING_SET: ReadonlySet<string> = new Set(BUILDING_TYPES);
export const isBuildingType = (t: string): t is BuildingType => BUILDING_SET.has(t);

/** Everything a `place` command can name. */
export type PlaceableType = BuiltStructureType | BuildingType;

export type StructureType =
  BuiltStructureType | MapStructureType | AttStructureType | BarricadeType | BuildingType;

export type ProjectileType = 'arrow' | 'bolt' | 'stone' | 'magic';

/** Size classes used for collision radii (TECH_PLAN §5.3). */
export type SizeClass = 'infantry' | 'troll' | 'ram' | 'catapult' | 'hero';

/** Siege machines (pop 3, knockback immune, ballista ×2). */
export const SIEGE_UNIT_TYPES = ['ram', 'catapult'] as const;

/** Target preference entries for priority lists (TECH_PLAN §5.4, §6). */
export type TargetCategory = 'hero' | 'infantry' | 'siege' | 'troll';
export type TargetPriority = TargetCategory | UnitType;

/** Hero classes (TECH_PLAN §7.2). */
export const HERO_CLASSES = ['knight', 'archer', 'mage', 'thief'] as const;
export type HeroClass = (typeof HERO_CLASSES)[number];

/** Traps (TECH_PLAN §5.5). */
export const TRAP_TYPES = ['spikes', 'burningOil', 'iceRune', 'trapdoor'] as const;
export type TrapType = (typeof TRAP_TYPES)[number];

/** Structure upgrades (TECH_PLAN §6.4). */
export type UpgradeId = 'stone' | 'reinforce';
