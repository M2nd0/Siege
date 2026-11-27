import {
  BUILT_STRUCTURE_TYPES,
  CellFlag,
  PLACEMENT_ZONES,
  STRUCTURE_STATS,
  TRAP_TYPES,
  Zone,
  reject,
  type BuiltStructureType,
  type CommandResult,
  type EntityId,
  type Layer,
  type Rect,
  type UpgradeId,
} from '@siege/shared';
import { refund, spend } from '../economy/economy';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { createStructure, distToRect, removeStructure } from './structures';

const GROUND_ZONES = Zone.FOREGATE | Zone.COURTYARD | Zone.CORE;
const BUILT: readonly string[] = BUILT_STRUCTURE_TYPES;
const TRAPS: readonly string[] = TRAP_TYPES;

export const isBuiltType = (t: string): t is BuiltStructureType => BUILT.includes(t);
export const isTrapType = (t: string): boolean => TRAPS.includes(t);

/** Quarter turns 0..3; the anchor cell is the footprint's min-x / min-z corner. */
export function footprintRect(type: BuiltStructureType, cx: number, cz: number, rot: number): Rect {
  const [w, d] = STRUCTURE_STATS[type].footprint;
  const odd = ((rot % 4) + 4) % 2 === 1;
  const W = odd ? d : w;
  const D = odd ? w : d;
  return { x0: cx, z0: cz, x1: cx + W, z1: cz + D };
}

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
  type: BuiltStructureType,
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
  const allowed = PLACEMENT_ZONES[type];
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

function phaseAllowsPlace(world: World, type: BuiltStructureType): string | null {
  const p = world.phase;
  if (p === 'PREP' || p === 'BATTLE') return null;
  if (p === 'OVERTIME') return isTrapType(type) ? null : 'overtime';
  return 'phase';
}

/** `place{structureType, cell, rot}` (TECH_PLAN §5.9). */
export function placeStructure(
  world: World,
  type: string,
  cx: number,
  cz: number,
  rot = 0,
): CommandResult {
  if (!isBuiltType(type)) return reject('type');
  const ph = phaseAllowsPlace(world, type);
  if (ph) return reject(ph);
  const chk = checkPlacement(world, type, cx, cz, rot);
  if (!chk.ok) return reject(chk.reason);
  const cost = STRUCTURE_STATS[type].cost;
  if (!spend(world, 'DEF', cost)) return reject('gold');
  const s = createStructure(world, type, 'DEF', chk.cells, chk.rect, {
    layer: chk.layer,
    rot: (rot * Math.PI) / 2,
  });
  s.invested = cost;
  return { ok: true, id: s.id };
}

function ownBuilt(world: World, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  if (!s || s.kind !== 'Structure' || !s.alive || s.side !== 'DEF' || s.mapKey !== null) {
    return null;
  }
  return isBuiltType(s.type) ? s : null;
}

/** `sell{id}`: PREP only, 100 % refund of everything invested (TECH_PLAN §5.5). */
export function sellStructure(world: World, id: EntityId): CommandResult {
  if (world.phase !== 'PREP') return reject('phase');
  const s = ownBuilt(world, id);
  if (!s) return reject('not_found');
  removeStructure(world, s);
  refund(world, 'DEF', Math.round(s.invested));
  return { ok: true, id };
}

/** `move{id, cell, rot}`: PREP only; sell + place without a gold change. */
export function moveStructure(
  world: World,
  id: EntityId,
  cx: number,
  cz: number,
  rot = 0,
): CommandResult {
  if (world.phase !== 'PREP') return reject('phase');
  const s = ownBuilt(world, id);
  if (!s || !isBuiltType(s.type)) return reject('not_found');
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
  const s = ownBuilt(world, id);
  if (!s) return reject('not_found');
  const def = STRUCTURE_STATS[s.type].upgrades[upgrade];
  if (!def || s.upgrades.includes(upgrade)) return reject('upgrade');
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
