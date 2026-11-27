import type { ProjectileType, StructureType } from '../entityTypes';

/** Per-structure stats (TECH_PLAN §6.4). Tower attack rules are completed in P2. */
export interface StructureStats {
  hp: number;
  cost: number;
  /** Footprint in cells [width along X, depth along Z] before rotation. */
  footprint: readonly [number, number];
  /** Height (m) used for projectile collision. */
  height: number;
  destructible: boolean;
  /** Blocks nav cells. Traps and ladders do not. */
  blocks: boolean;
  /** Units pick it as an aggro target by proximity (towers, ladders). Walls, gates and the
   *  core are attacked only when they block the path or are an explicit target. */
  aggroTarget: boolean;
  /** Gate: passable for its own side. */
  gate: boolean;
  damage: number;
  interval: number;
  range: number;
  projectile: ProjectileType | null;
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
};

export const STRUCTURE_STATS: Record<StructureType, StructureStats> = {
  // ---- defender built (§6.4) ----
  arrowTower: {
    ...s,
    hp: 600,
    cost: 150,
    footprint: [3, 3],
    height: 8,
    aggroTarget: true,
    damage: 15,
    interval: 1.0,
    range: 28,
    projectile: 'arrow',
  },
  ballista: {
    ...s,
    hp: 700,
    cost: 220,
    footprint: [3, 3],
    height: 6,
    aggroTarget: true,
    damage: 120,
    interval: 4.0,
    range: 35,
    projectile: 'bolt',
  },
  magicTower: {
    ...s,
    hp: 500,
    cost: 200,
    footprint: [3, 3],
    height: 8,
    aggroTarget: true,
    damage: 10,
    interval: 1.5,
    range: 24,
    projectile: 'magic',
  },
  listeningPost: {
    ...s,
    hp: 300,
    cost: 100,
    footprint: [2, 2],
    height: 4,
    aggroTarget: true,
  },
  spikes: { ...s, hp: 1, cost: 40, footprint: [2, 2], blocks: false, destructible: false },
  burningOil: { ...s, hp: 1, cost: 80, footprint: [1, 1], blocks: false, destructible: false },
  iceRune: { ...s, hp: 1, cost: 50, footprint: [2, 2], blocks: false, destructible: false },
  trapdoor: { ...s, hp: 1, cost: 90, footprint: [2, 2], blocks: false, destructible: false },
  woodWall: { ...s, hp: 400, cost: 30, footprint: [2, 1], height: 3 },
  stoneWall: { ...s, hp: 1000, cost: 70, footprint: [2, 1], height: 4 },
  gate: { ...s, hp: 1500, cost: 150, footprint: [4, 1], height: 4, gate: true },
  reinforcementGate: {
    ...s,
    hp: 800,
    cost: 200,
    footprint: [4, 4],
    height: 4,
    aggroTarget: true,
  },
  // ---- attacker ----
  ladder: { ...s, hp: 150, blocks: false, aggroTarget: true, height: 8 },
  // ---- map (§6.4) ----
  map_wall: { ...s, hp: 1500, height: 8 },
  map_wall_weak: { ...s, hp: 900, height: 8 },
  map_gate: { ...s, hp: 3000, height: 8, gate: true },
  map_inner_wall: { ...s, hp: 2000, height: 10 },
  map_inner_gate: { ...s, hp: 2500, height: 10, gate: true },
  core: { ...s, hp: 6000, height: 4 },
};

/** Visual damage stage thresholds as HP fractions (TECH_PLAN §11.3): 100–66, 66–33, 33–0. */
export const STRUCTURE_STAGE_THRESHOLDS = [2 / 3, 1 / 3] as const;
