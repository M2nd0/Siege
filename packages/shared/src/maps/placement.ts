/**
 * Placement geometry shared by the simulation (authoritative check) and the client (ghost
 * preview, TECH_PLAN §11.4): footprint rectangles and the static part of the §5.2 validity rule
 * (zones, stairs, cellar exit, wall-walk). The dynamic part (structures, units) needs the world.
 */
import type { BuildingType, BuiltStructureType, PlaceableType } from '../entityTypes';
import { BUILDINGS } from '../balance/buildings';
import { PLACEMENT_ZONES, STRUCTURE_STATS } from '../balance/structures';
import { CellFlag, WALLWALK_NONE, Zone, type BuiltMap, type Rect } from './types';
import type { Layer } from '../types';

const GROUND_ZONES =
  Zone.FOREGATE |
  Zone.COURTYARD |
  Zone.CORE |
  Zone.ATT_BASE |
  Zone.ATT_FORWARD |
  Zone.FOREST |
  Zone.ATT_BELT;

const isBuilding = (t: string): t is BuildingType => t in BUILDINGS;

/** Allowed `Zone` bitmask of a placeable type. */
export function placementZones(type: PlaceableType): number {
  return isBuilding(type) ? BUILDINGS[type].zones : PLACEMENT_ZONES[type];
}

/** Quarter turns 0..3; the anchor cell is the footprint's min-x / min-z corner. */
export function footprintRect(type: PlaceableType, cx: number, cz: number, rot: number): Rect {
  const [w, d] = STRUCTURE_STATS[type].footprint;
  const odd = ((rot % 4) + 4) % 2 === 1;
  const W = odd ? d : w;
  const D = odd ? w : d;
  return { x0: cx, z0: cz, x1: cx + W, z1: cz + D };
}

/** Anchor cell that centres the footprint on a world point (ghost preview snapping, 1 m grid). */
export function anchorForPoint(
  type: PlaceableType,
  x: number,
  z: number,
  rot: number,
): { x: number; z: number } {
  const r = footprintRect(type, 0, 0, rot);
  return { x: Math.round(x - r.x1 / 2), z: Math.round(z - r.z1 / 2) };
}

export type StaticPlacement =
  { ok: true; layer: Layer; rect: Rect; cells: number[] } | { ok: false; reason: string };

/**
 * Static validity (TECH_PLAN §5.2): bounds, allowed zones, no stair cell, no cellar exit. All
 * footprint cells on Z_WALL place on the wall-walk (layer 1), otherwise on the ground.
 */
export function staticPlacement(
  map: BuiltMap,
  type: PlaceableType,
  cx: number,
  cz: number,
  rot: number,
): StaticPlacement {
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
  if (onWall && !(allowed & Zone.WALL)) return { ok: false, reason: 'zone' };
  const stairTops = new Set(map.stairs.map((s) => s.wall));
  for (const c of cells) {
    if (onWall) {
      if (map.wallWalkOwner[c] === WALLWALK_NONE) return { ok: false, reason: 'zone' };
      if (stairTops.has(c)) return { ok: false, reason: 'stairs' };
    } else {
      if (!(map.zones[c]! & allowed & GROUND_ZONES)) return { ok: false, reason: 'zone' };
      const f = map.cellFlags[c]!;
      if (f & CellFlag.STAIR) return { ok: false, reason: 'stairs' };
      if (f & CellFlag.CELLAR_EXIT) return { ok: false, reason: 'cellar_exit' };
    }
  }
  return { ok: true, layer: onWall ? 1 : 0, rect, cells };
}

/** Footprint rectangle of a built structure entity from its centre and yaw (snapshot data). */
export function rectOfBuilt(type: PlaceableType, x: number, z: number, yaw: number): Rect {
  const quarter = Math.round(yaw / (Math.PI / 2));
  const r = footprintRect(type, 0, 0, quarter);
  const x0 = Math.round(x - r.x1 / 2);
  const z0 = Math.round(z - r.z1 / 2);
  return { x0, z0, x1: x0 + r.x1, z1: z0 + r.z1 };
}

/**
 * Wall drag-line (TECH_PLAN §11.4): anchors of 2 m wall pieces from the start to the end point,
 * along the dominant axis. Rotation 0 runs along X, 1 along Z.
 */
export function wallLine(
  type: BuiltStructureType,
  from: { x: number; z: number },
  to: { x: number; z: number },
  maxPieces = 64,
): { cells: { x: number; z: number }[]; rot: number } {
  const alongX = Math.abs(to.x - from.x) >= Math.abs(to.z - from.z);
  const rot = alongX ? 0 : 1;
  const len = STRUCTURE_STATS[type].footprint[0];
  const start = anchorForPoint(type, from.x, from.z, rot);
  const delta = alongX ? to.x - from.x : to.z - from.z;
  const n = Math.min(maxPieces, Math.floor(Math.abs(delta) / len + 0.5) + 1);
  const dir = Math.sign(delta) || 1;
  const cells: { x: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    cells.push(
      alongX
        ? { x: start.x + dir * i * len, z: start.z }
        : { x: start.x, z: start.z + dir * i * len },
    );
  }
  return { cells, rot };
}
