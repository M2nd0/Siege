import type {
  ProjectileType,
  SizeClass,
  StructureType,
  TargetPriority,
  UnitType,
} from '../entityTypes';

export type AttackKind = 'melee' | 'ranged' | 'none';

/** Per-unit stats (TECH_PLAN §6.3 attacker units, §6.4 defender guards). */
export interface UnitStats {
  hp: number;
  /** Move speed (m/s). */
  speed: number;
  /** Damage per hit (heal per second for the priest). */
  damage: number;
  /** Attack interval (s). */
  interval: number;
  /** Attack range (m), surface to surface. */
  range: number;
  /** Minimum range (m), catapult only. */
  minRange: number;
  cost: number;
  size: SizeClass;
  attack: AttackKind;
  projectile: ProjectileType | null;
  /** Area-of-effect radius of a hit (m), 0 = single target. */
  aoeRadius: number;
  /** Damage multiplier against structures. */
  vsStructures: number;
  /** Damage multiplier against units (catapult ×0.5). */
  vsUnits: number;
  /** Fraction of incoming damage removed. */
  armor: number;
  /** Population cost (troll 5, siege machines 3). */
  pop: number;
  /** Siege machines and the troll are not knocked back. */
  knockbackImmune: boolean;
  /** Extra range while standing on the wall-walk (crossbowman +5). */
  wallWalkRangeBonus: number;
  /** Attacks structures only (ram). */
  structuresOnly: boolean;
  /** Auto-targets the nearest enemy structure in range (catapult, §5.6). */
  prefersStructures: boolean;
  /** Can neither target nor damage the core, not even with splash (catapult, DECISIONS P6). */
  ignoresCore: boolean;
  /** Preferred target types, best first (§5.4); empty = nearest. */
  priority: readonly TargetPriority[];
  /** Takes no damage and is never targeted; dies only with its wall segment (wall archer). */
  immortal: boolean;
}

const base = {
  minRange: 0,
  aoeRadius: 0,
  vsStructures: 1,
  vsUnits: 1,
  armor: 0,
  pop: 1,
  knockbackImmune: false,
  projectile: null,
  wallWalkRangeBonus: 0,
  structuresOnly: false,
  prefersStructures: false,
  ignoresCore: false,
  priority: [],
  immortal: false,
} as const;

export const UNIT_STATS: Record<UnitType, UnitStats> = {
  // ---- attacker (§6.3) ----
  swordsman: {
    ...base,
    hp: 120,
    speed: 3.2,
    damage: 14,
    interval: 1.0,
    range: 1.6,
    cost: 30,
    size: 'infantry',
    attack: 'melee',
    vsStructures: 0.5,
  },
  shieldbearer: {
    ...base,
    hp: 200,
    speed: 2.8,
    damage: 8,
    interval: 1.2,
    range: 1.6,
    cost: 40,
    size: 'infantry',
    attack: 'melee',
  },
  archer: {
    ...base,
    hp: 70,
    speed: 3.2,
    damage: 12,
    interval: 1.5,
    range: 22,
    cost: 35,
    size: 'infantry',
    attack: 'ranged',
    projectile: 'arrow',
    vsStructures: 0.2,
  },
  ram: {
    ...base,
    hp: 900,
    speed: 1.4,
    damage: 180,
    interval: 3.0,
    range: 2.5,
    cost: 250,
    size: 'ram',
    attack: 'melee',
    structuresOnly: true,
    pop: 3,
    knockbackImmune: true,
  },
  catapult: {
    ...base,
    hp: 400,
    speed: 1.2,
    damage: 120,
    interval: 6.0,
    range: 45,
    minRange: 12,
    cost: 300,
    size: 'catapult',
    attack: 'ranged',
    projectile: 'stone',
    aoeRadius: 3,
    vsUnits: 0.5,
    structuresOnly: true,
    prefersStructures: true,
    pop: 3,
    knockbackImmune: true,
  },
  sapper: {
    ...base,
    hp: 80,
    speed: 3.0,
    damage: 6,
    interval: 1.2,
    range: 1.6,
    cost: 120,
    size: 'infantry',
    attack: 'melee',
  },
  // Pontooner (2026-12-11): unarmed bridge builder; deploys a pontoon bridge over the moat.
  pontooner: {
    ...base,
    hp: 90,
    speed: 2.8,
    damage: 0,
    interval: 1.0,
    range: 0,
    cost: 1000,
    size: 'infantry',
    attack: 'none',
  },
  sniper: {
    ...base,
    hp: 60,
    speed: 3.0,
    damage: 45,
    interval: 4.0,
    range: 40,
    cost: 90,
    size: 'infantry',
    attack: 'ranged',
    projectile: 'arrow',
    priority: ['hero', 'crossbowman', 'archer', 'priest'],
  },
  troll: {
    ...base,
    hp: 1800,
    speed: 2.6,
    damage: 60,
    interval: 2.0,
    range: 2.5,
    cost: 0,
    size: 'troll',
    attack: 'melee',
    aoeRadius: 2.5,
    vsStructures: 2.0,
    pop: 5,
    knockbackImmune: false,
  },
  // ---- defender guards (§6.4) ----
  footman: {
    ...base,
    hp: 150,
    speed: 3.0,
    damage: 14,
    interval: 1.0,
    range: 1.6,
    cost: 50,
    size: 'infantry',
    attack: 'melee',
  },
  crossbowman: {
    ...base,
    hp: 80,
    speed: 3.0,
    damage: 22,
    interval: 2.0,
    range: 25,
    cost: 60,
    size: 'infantry',
    attack: 'ranged',
    projectile: 'bolt',
    wallWalkRangeBonus: 5,
  },
  priest: {
    ...base,
    hp: 70,
    speed: 3.0,
    damage: 12,
    interval: 1.0,
    range: 10,
    cost: 80,
    size: 'infantry',
    attack: 'none',
  },
  // ---- defender, one per wall segment (2026-12-11) ----
  wallArcher: {
    ...base,
    hp: 1,
    speed: 3.0,
    damage: 12,
    interval: 2.0,
    range: 25,
    cost: 300,
    size: 'infantry',
    attack: 'ranged',
    projectile: 'arrow',
    wallWalkRangeBonus: 5,
    immortal: true,
  },
  // ---- defender worker, trained by the masons' hut (2026-12-12): never fights ----
  worker: {
    ...base,
    hp: 60,
    speed: 3.5,
    damage: 0,
    interval: 1,
    range: 0,
    cost: 0,
    size: 'infantry',
    attack: 'none',
    pop: 0,
  },
};

type Attacker = UnitType | StructureType;
type Victim = UnitType | StructureType;

const WALLS: readonly StructureType[] = [
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'woodWall',
  'stoneWall',
];

/**
 * Wall segments that can take one wall archer each (2026-12-11): the castle's outer and inner
 * walls and the defender's built walls. Gates and the core do not qualify.
 */
export const WALL_ARCHER_WALLS: readonly StructureType[] = WALLS;
const vs = (keys: readonly Victim[], m: number): Partial<Record<Victim, number>> =>
  Object.fromEntries(keys.map((k) => [k, m]));

/**
 * Per attacker/victim type damage multipliers (`vsTypeMult`, TECH_PLAN §5.4), on top of the
 * attacker's `vsStructures` / `vsUnits`. Ram: walls ×0.4 (gates ×1.0). Arrows and crossbow
 * bolts vs ram ×0.3. Ballista ×2 vs siege machines and the troll.
 */
export const VS_TYPE_MULT: Partial<Record<Attacker, Partial<Record<Victim, number>>>> = {
  ram: vs(WALLS, 0.4),
  archer: { ram: 0.3 },
  sniper: { ram: 0.3 },
  crossbowman: { ram: 0.3 },
  arrowTower: { ram: 0.3 },
  catapult: { core: 0.8 },
  ballista: vs(['ram', 'catapult', 'troll'], 2),
};
