import {
  BUILDINGS,
  BUILT_STRUCTURE_TYPES,
  CellFlag,
  ECONOMY,
  isBuildingType,
  placementZones,
  STRUCTURE_STATS,
  TRAP_TYPES,
  Zone,
  reject,
  type BuildingType,
  type BuiltStructureType,
  type CommandResult,
  type PlaceableType,
  type Side,
  type EntityId,
  type Layer,
  type Rect,
  type UpgradeId,
  footprintRect,
} from '@siege/shared';
import { refund, spend } from '../economy/economy';
import { clearQueueOf } from '../economy/queue';
import { isUnlocked, requirementMet } from '../economy/tech';
import { secondsToTicks } from '../time';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import {
  createStructure,
  distToRect,
  hasWallArcher,
  releaseWallArchers,
  removeStructure,
} from './structures';

const GROUND_ZONES =
  Zone.FOREGATE |
  Zone.COURTYARD |
  Zone.CORE |
  Zone.ATT_BASE |
  Zone.ATT_FORWARD |
  Zone.FOREST |
  Zone.ATT_BELT;
const BUILT: readonly string[] = BUILT_STRUCTURE_TYPES;
const TRAPS: readonly string[] = TRAP_TYPES;

export const isBuiltType = (t: string): t is BuiltStructureType => BUILT.includes(t);
export const isPlaceableType = (t: string): t is PlaceableType =>
  isBuiltType(t) || isBuildingType(t);
export const isTrapType = (t: string): boolean => TRAPS.includes(t);

export { footprintRect };

export type PlacementCheck =
  { ok: true; layer: Layer; cells: number[]; rect: Rect } | { ok: false; reason: string };

/**
 * Placement validation (TECH_PLAN §5.2): every footprint cell lies in a zone allowed for the
 * type, is free of structures and units, and is not a stair cell or the cellar exit. Z_WALL
 * placements go on the wall-walk (layer 1), all others on the ground. `ignoreId` is the
 * structure being moved.
 */
export function checkPlacement(
  world: World,
  type: PlaceableType,
  cx: number,
  cz: number,
  rot: number,
  ignoreId: EntityId | 0 = 0,
): PlacementCheck {
  const map = world.map;
  const nav = world.nav;
  const N = map.size;
  if (!Number.isInteger(cx) || !Number.isInteger(cz) || !Number.isInteger(rot)) {
    return { ok: false, reason: 'bad_cell' };
  }
  const rect = footprintRect(type, cx, cz, rot);
  if (rect.x0 < 0 || rect.z0 < 0 || rect.x1 > N || rect.z1 > N) {
    return { ok: false, reason: 'out_of_bounds' };
  }
  const allowed = placementZones(type);
  const cells: number[] = [];
  for (let z = rect.z0; z < rect.z1; z++)
    for (let x = rect.x0; x < rect.x1; x++) cells.push(z * N + x);
  const onWall = cells.every((c) => (map.zones[c]! & Zone.WALL) !== 0);
  const layer: Layer = onWall ? 1 : 0;
  if (onWall && !(allowed & Zone.WALL)) return { ok: false, reason: 'zone' };
  const stairTops = new Set(map.stairs.map((s) => s.wall));
  for (const c of cells) {
    if (onWall) {
      if (nav.walkable[nav.n + c] !== 1) return { ok: false, reason: 'zone' };
      if (stairTops.has(c)) return { ok: false, reason: 'stairs' };
    } else {
      if (!(map.zones[c]! & allowed & GROUND_ZONES)) return { ok: false, reason: 'zone' };
      const f = map.cellFlags[c]!;
      if (f & CellFlag.STAIR) return { ok: false, reason: 'stairs' };
      if (f & CellFlag.CELLAR_EXIT) return { ok: false, reason: 'cellar_exit' };
      if (nav.walkable[c] !== 1) return { ok: false, reason: 'blocked' };
    }
    const sid = nav.structAt[layer * nav.n + c]!;
    if (sid !== 0 && sid !== ignoreId) return { ok: false, reason: 'occupied' };
  }
  for (const e of world.entities.values()) {
    if (!e.alive || e.id === ignoreId) continue;
    if (e.kind === 'Structure') {
      if (e.layer !== layer || e.rubble) continue;
      if (
        e.rect.x0 < rect.x1 &&
        e.rect.x1 > rect.x0 &&
        e.rect.z0 < rect.z1 &&
        e.rect.z1 > rect.z0
      ) {
        return { ok: false, reason: 'occupied' };
      }
    } else if (e.kind === 'Unit') {
      if (e.layer !== layer || e.underground) continue;
      if (distToRect(e.pos.x, e.pos.z, rect) < e.radius) return { ok: false, reason: 'units' };
    }
  }
  return { ok: true, layer, cells, rect };
}

function phaseAllowsPlace(world: World, type: PlaceableType): string | null {
  const p = world.phase;
  if (p === 'PREP' || p === 'BATTLE') return null;
  // OVERTIME: traps only; no towers, walls, gates or buildings (v1.1 §3.4).
  if (p === 'OVERTIME') return isTrapType(type) ? null : 'overtime';
  return 'phase';
}

/** Alive buildings of a type on a side (construction sites count). */
export function buildingCount(world: World, side: Side, type: BuildingType): number {
  let n = 0;
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.alive && e.side === side && e.type === type) n++;
  }
  return n;
}

/**
 * `place{structureType, cell, rot}` (TECH_PLAN §5.9, v1.1 §3.4). DEF structures are DEF-only;
 * buildings belong to the side of their table row. Buildings placed in PREP are finished at
 * once; in BATTLE they start as a construction site at 25 % HP (cost paid now).
 */
export function placeStructure(
  world: World,
  type: string,
  cx: number,
  cz: number,
  rot = 0,
  side: Side = 'DEF',
): CommandResult {
  if (!isPlaceableType(type)) return reject('type');
  const building = isBuildingType(type) ? BUILDINGS[type] : null;
  if (building ? building.side !== side || building.start : side !== 'DEF') return reject('side');
  const ph = phaseAllowsPlace(world, type);
  if (ph) return reject(ph);
  // v1.1 §4: structures and traps need their unlocking building, buildings their requirement.
  if (
    building
      ? !requirementMet(world, side, type as BuildingType)
      : !isUnlocked(world, side, type as BuiltStructureType)
  )
    return reject('locked');
  if (
    building &&
    building.limit > 0 &&
    buildingCount(world, side, type as BuildingType) >= building.limit
  ) {
    return reject('limit');
  }
  const chk = checkPlacement(world, type, cx, cz, rot);
  if (!chk.ok) return reject(chk.reason);
  const cost = STRUCTURE_STATS[type].cost;
  if (!spend(world, side, cost)) return reject('gold');
  const s = createStructure(world, type, side, chk.cells, chk.rect, {
    layer: chk.layer,
    rot: (rot * Math.PI) / 2,
  });
  s.invested = cost;
  if (building && world.phase !== 'PREP' && building.buildSeconds > 0) {
    const ticks = Math.max(1, secondsToTicks(building.buildSeconds));
    s.hp = s.maxHp * ECONOMY.constructionStartHpFrac;
    s.construction = {
      endTick: world.tick + ticks,
      totalTicks: ticks,
      hpPerTick: (s.maxHp * (1 - ECONOMY.constructionStartHpFrac)) / ticks,
    };
  }
  return { ok: true, id: s.id };
}

/**
 * Construction sites grow linearly to 100 % HP over their build time; damage taken meanwhile
 * slows nothing (v1.1 §3.4). Emits `building_done`.
 */
export function updateConstruction(world: World): void {
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || !e.construction || !e.alive) continue;
    const c = e.construction;
    e.hp = Math.min(e.maxHp, e.hp + c.hpPerTick);
    if (world.tick + 1 >= c.endTick) {
      e.construction = null;
      world.techVersion++;
      world.events.push({ t: 'building_done', id: e.id, side: e.side });
    }
  }
}

/** Own placeable structure (built DEF structure or building, never a start building). */
function ownPlaced(world: World, side: Side, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  if (!s || s.kind !== 'Structure' || !s.alive || s.side !== side || s.mapKey !== null) {
    return null;
  }
  if (isBuildingType(s.type)) return BUILDINGS[s.type].start ? null : s;
  return isBuiltType(s.type) ? s : null;
}

/**
 * `sell{id}` (TECH_PLAN §5.5, v1.1 §3.4): PREP refunds 100 % of everything invested. Buildings
 * can also be sold in BATTLE / OVERTIME for 50 %, unless they took damage in the last 5 s.
 */
export function sellStructure(world: World, id: EntityId, side: Side = 'DEF'): CommandResult {
  const s = ownPlaced(world, side, id);
  if (!s) return reject('not_found');
  let frac: number = ECONOMY.sellRefund;
  if (world.phase !== 'PREP') {
    if (!isBuildingType(s.type)) return reject('phase');
    if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return reject('phase');
    if (world.tick - s.lastHitTick < secondsToTicks(ECONOMY.sellBlockedAfterHit)) {
      return reject('under_attack');
    }
    frac = ECONOMY.battleSellRefund;
  }
  releaseWallArchers(world, s, null, 'other');
  removeStructure(world, s);
  clearQueueOf(world, s.id);
  refund(world, side, Math.round(s.invested * frac));
  return { ok: true, id };
}

/** `move{id, cell, rot}`: PREP only; sell + place without a gold change. */
export function moveStructure(
  world: World,
  id: EntityId,
  cx: number,
  cz: number,
  rot = 0,
  side: Side = 'DEF',
): CommandResult {
  if (world.phase !== 'PREP') return reject('phase');
  const s = ownPlaced(world, side, id);
  if (!s || !isPlaceableType(s.type)) return reject('not_found');
  if (hasWallArcher(world, s)) return reject('has_archer');
  const chk = checkPlacement(world, s.type, cx, cz, rot, s.id);
  if (!chk.ok) return reject(chk.reason);
  const nav = world.nav;
  if (s.blocks) nav.setStructureCells(s.layer, s.cells, 0);
  s.cells = chk.cells;
  s.rect = chk.rect;
  s.layer = chk.layer;
  s.rot = (rot * Math.PI) / 2;
  s.pos = {
    x: (chk.rect.x0 + chk.rect.x1) / 2,
    y: chk.layer === 1 ? nav.wallWalkHeight : 0,
    z: (chk.rect.z0 + chk.rect.z1) / 2,
  };
  const hidden = STRUCTURE_STATS[s.type].hidden;
  s.hiddenFromAtt = hidden === 'always' || (hidden === 'offWall' && s.layer !== 1);
  if (s.blocks) nav.setStructureCells(s.layer, s.cells, s.id);
  nav.markDirty();
  return { ok: true, id };
}

/** `upgrade{id, upgrade}`: wood → stone wall, gate reinforcement (TECH_PLAN §6.4). */
export function upgradeStructure(world: World, id: EntityId, upgrade: UpgradeId): CommandResult {
  if (world.phase !== 'PREP' && world.phase !== 'BATTLE') return reject('phase');
  const s = ownPlaced(world, 'DEF', id);
  if (!s || !isBuiltType(s.type)) return reject('not_found');
  const def = STRUCTURE_STATS[s.type].upgrades[upgrade];
  if (!def || s.upgrades.includes(upgrade)) return reject('upgrade');
  if (!isUnlocked(world, 'DEF', upgrade === 'stone' ? 'stoneWall' : upgrade)) {
    return reject('locked');
  }
  if (!spend(world, 'DEF', def.cost)) return reject('gold');
  if (def.toType) {
    const to = STRUCTURE_STATS[def.toType];
    const bonus = to.hp - s.maxHp;
    s.type = def.toType;
    s.maxHp = to.hp;
    s.hp += bonus;
    s.height = to.height;
  }
  if (def.maxHpBonusFrac > 0) {
    const bonus = STRUCTURE_STATS[s.type].hp * def.maxHpBonusFrac;
    s.maxHp += bonus;
    s.hp += bonus;
  }
  s.upgrades.push(upgrade);
  s.invested += def.cost;
  world.nav.markDirty();
  return { ok: true, id };
}
