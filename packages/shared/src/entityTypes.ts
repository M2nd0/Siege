/** Entity type identifiers shared by sim, protocol, client and catalog (TECH_PLAN §5.1, §6). */

export const ATT_UNIT_TYPES = [
  'swordsman',
  'shieldbearer',
  'archer',
  'ladderBearer',
  'ram',
  'catapult',
  'siegeTower',
  'sapper',
  'sniper',
  'troll',
] as const;
export type AttUnitType = (typeof ATT_UNIT_TYPES)[number];

export const DEF_GUARD_TYPES = ['footman', 'crossbowman', 'priest'] as const;
export type DefGuardType = (typeof DEF_GUARD_TYPES)[number];

export type UnitType = AttUnitType | DefGuardType;
export const UNIT_TYPES: readonly UnitType[] = [...ATT_UNIT_TYPES, ...DEF_GUARD_TYPES];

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
export type AttStructureType = 'ladder';

export type StructureType = BuiltStructureType | MapStructureType | AttStructureType;

export type ProjectileType = 'arrow' | 'bolt' | 'stone' | 'magic';

/** Size classes used for collision radii (TECH_PLAN §5.3). */
export type SizeClass = 'infantry' | 'troll' | 'ram' | 'catapult' | 'siegeTower' | 'hero';

/** Siege machines (pop 3, knockback immune, ballista ×2). */
export const SIEGE_UNIT_TYPES = ['ram', 'catapult', 'siegeTower'] as const;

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
