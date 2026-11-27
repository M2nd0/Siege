import type { ProjectileType, SizeClass, UnitType } from '../entityTypes';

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
  ladderBearer: {
    ...base,
    hp: 90,
    speed: 2.6,
    damage: 8,
    interval: 1.2,
    range: 1.6,
    cost: 45,
    size: 'infantry',
    attack: 'melee',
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
    pop: 3,
    knockbackImmune: true,
  },
  siegeTower: {
    ...base,
    hp: 1400,
    speed: 1.0,
    damage: 0,
    interval: 0,
    range: 0,
    cost: 350,
    size: 'siegeTower',
    attack: 'none',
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
    knockbackImmune: true,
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
};
