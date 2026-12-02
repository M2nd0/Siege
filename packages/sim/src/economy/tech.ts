import {
  BUILDINGS,
  BUILDING_TYPES,
  ECONOMY,
  UNIT_STATS,
  footprintRect,
  isBuildingType,
  type BuildingType,
  type EntityId,
  type Side,
  type TechItem,
  type UnitType,
} from '@siege/shared';
import { createStructure } from '../structures/structures';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { isFinishedBuilding } from './economy';

/**
 * Tech tree (v1.1 §4): units, structures, traps, upgrades and abilities need a finished, alive
 * own production building that unlocks them. Start buildings (War Camp, Guardhouse) are placed
 * for free at round start.
 */

/** Which building types unlock each item (built once from the config). */
const UNLOCKED_BY = new Map<TechItem, BuildingType[]>();
for (const t of BUILDING_TYPES) {
  for (const item of BUILDINGS[t].unlocks) {
    const list = UNLOCKED_BY.get(item) ?? [];
    list.push(t);
    UNLOCKED_BY.set(item, list);
  }
}

/** Items no building unlocks are always available (e.g. the barricade, the troll). */
export const isTechGated = (item: TechItem): boolean => UNLOCKED_BY.has(item);

export const unlockersOf = (item: TechItem): readonly BuildingType[] => UNLOCKED_BY.get(item) ?? [];

/** Finished, alive own building of a type (start buildings are always finished). */
const isLiveFinished = (s: StructureEntity, side: Side): boolean =>
  s.alive && !s.rubble && s.side === side && isFinishedBuilding(s);

/** Finished own building types of a side (the "tech state"), in `BUILDING_TYPES` order. */
export function finishedBuildingTypes(world: World, side: Side): BuildingType[] {
  const have = techSets(world)[side];
  return BUILDING_TYPES.filter((t) => have.has(t));
}

/** Finished own building types per side, cached until a structure appears, dies or finishes. */
function techSets(world: World): { ATT: Set<string>; DEF: Set<string> } {
  const c = world.techCache;
  if (c && c.version === world.techVersion) return c;
  const next = { version: world.techVersion, ATT: new Set<string>(), DEF: new Set<string>() };
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && isBuildingType(e.type) && isLiveFinished(e, e.side)) {
      next[e.side].add(e.type);
    }
  }
  world.techCache = next;
  return next;
}

export function hasFinished(world: World, side: Side, type: BuildingType): boolean {
  return techSets(world)[side].has(type);
}

/** The item is available to `side` now (tech locks off → always). */
export function isUnlocked(world: World, side: Side, item: TechItem): boolean {
  if (!world.techLocks) return true;
  const by = UNLOCKED_BY.get(item);
  if (!by) return true;
  return by.some((t) => BUILDINGS[t].side === side && hasFinished(world, side, t));
}

/** A building's own requirement (§4 "Requires") is met. */
export function requirementMet(world: World, side: Side, type: BuildingType): boolean {
  const req = BUILDINGS[type].requires;
  return !world.techLocks || req === null || hasFinished(world, side, req);
}

/**
 * Guardhouse fallback (§4.2): with the Guardhouse gone, footmen are bought at the core for
 * +20 %. Returns true while the fallback applies.
 */
export function footmanFallback(world: World): boolean {
  return world.techLocks && !isUnlocked(world, 'DEF', 'footman');
}

/** Whether `side` may buy `type` (unlocked, or the footman core fallback). */
export function canBuyUnit(world: World, side: Side, type: UnitType): boolean {
  if (isUnlocked(world, side, type)) return true;
  return side === 'DEF' && type === 'footman';
}

/** Unit price now (footmen cost more while the Guardhouse fallback applies). */
export function unitCost(world: World, side: Side, type: UnitType): number {
  const base = UNIT_STATS[type].cost;
  if (side === 'DEF' && type === 'footman' && footmanFallback(world)) {
    return Math.round(base * ECONOMY.guardhouseFallbackCostMult);
  }
  return base;
}

/**
 * Nearest finished own building that unlocks `type`, measured from `from`; null if none (the
 * caller then uses the default spawn: deploy zone / core).
 */
export function nearestUnlocker(
  world: World,
  side: Side,
  type: UnitType,
  from: { x: number; z: number },
): StructureEntity | null {
  const by = UNLOCKED_BY.get(type);
  if (!by) return null;
  let best: StructureEntity | null = null;
  let bestD = Infinity;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || !isLiveFinished(e, side)) continue;
    if (!by.includes(e.type as BuildingType)) continue;
    const d = Math.hypot(e.pos.x - from.x, e.pos.z - from.z);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/** The building unlocks `type` (explicit spawn building check). */
export function buildingUnlocks(s: StructureEntity, type: UnitType): boolean {
  return isBuildingType(s.type) && BUILDINGS[s.type].unlocks.includes(type);
}

/** Places the free start buildings (War Camp, Guardhouse) at their fixed cells (§4). */
export function spawnStartBuildings(world: World): EntityId[] {
  const N = world.map.size;
  const ids: EntityId[] = [];
  for (const t of BUILDING_TYPES) {
    const def = BUILDINGS[t];
    if (!def.start || !def.startCell) continue;
    const rect = footprintRect(t, def.startCell.x, def.startCell.z, 0);
    const cells: number[] = [];
    for (let z = rect.z0; z < rect.z1; z++)
      for (let x = rect.x0; x < rect.x1; x++) cells.push(z * N + x);
    const s = createStructure(world, t, def.side, cells, rect);
    ids.push(s.id);
  }
  world.nav.markDirty();
  return ids;
}
