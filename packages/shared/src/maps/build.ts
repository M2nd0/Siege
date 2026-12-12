import type { Vec2 } from '../math';
import type { MapStructureType } from '../entityTypes';
import { STRUCTURE_STATS } from '../balance/structures';
import {
  CellFlag,
  WALLWALK_BASTION,
  WALLWALK_NONE,
  TERRAIN_FLAGS,
  Zone,
  type BuiltMap,
  type MapDef,
  type MapPaint,
  type MapStructureDef,
  type Rect,
  type StairDef,
  type WallRingDef,
  type WallSideName,
} from './types';

/** Distance from point p to segment ab on the X/Z plane. */
export function distPointSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const len2 = abx * abx + abz * abz;
  let t = len2 > 0 ? ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = a.x + abx * t - p.x;
  const dz = a.z + abz * t - p.z;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Distance from point p to a polyline. */
export function distPointPolyline(p: Vec2, line: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    best = Math.min(best, distPointSegment(p, line[i] as Vec2, line[i + 1] as Vec2));
  }
  return best;
}

export const inRect = (r: Rect, x: number, z: number): boolean =>
  x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1;

function rectCells(r: Rect, size: number): number[] {
  const out: number[] = [];
  for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) out.push(z * size + x);
  return out;
}

const rectCenter = (r: Rect): Vec2 => ({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 });

/**
 * Splits a wall ring into segment rects. North/south walls own the corners; west/east
 * segment slots are clipped to the span between them. The gate replaces the slots it covers.
 */
function wallRingRects(
  ring: WallRingDef,
): { side: WallSideName; slot: number; rect: Rect; isGate: boolean }[] {
  const { rect: R, thickness: t, segmentLength: L, gate } = ring;
  const out: { side: WallSideName; slot: number; rect: Rect; isGate: boolean }[] = [];
  const sides: WallSideName[] = ['north', 'east', 'south', 'west'];
  for (const side of sides) {
    const horizontal = side === 'north' || side === 'south';
    const start = horizontal ? R.x0 : R.z0;
    const end = horizontal ? R.x1 : R.z1;
    const slots = Math.round((end - start) / L);
    let gateEmitted = false;
    for (let i = 0; i < slots; i++) {
      let a = start + i * L;
      let b = a + L;
      if (gate.side === side && a < gate.to && b > gate.from) {
        if (!gateEmitted) {
          gateEmitted = true;
          out.push({ side, slot: i, rect: sideRect(side, R, t, gate.from, gate.to), isGate: true });
        }
        continue;
      }
      if (!horizontal) {
        a = Math.max(a, R.z0 + t);
        b = Math.min(b, R.z1 - t);
      }
      out.push({ side, slot: i, rect: sideRect(side, R, t, a, b), isGate: false });
    }
  }
  return out;
}

function sideRect(side: WallSideName, R: Rect, t: number, a: number, b: number): Rect {
  switch (side) {
    case 'north':
      return { x0: a, x1: b, z0: R.z0, z1: R.z0 + t };
    case 'south':
      return { x0: a, x1: b, z0: R.z1 - t, z1: R.z1 };
    case 'west':
      return { x0: R.x0, x1: R.x0 + t, z0: a, z1: b };
    case 'east':
      return { x0: R.x1 - t, x1: R.x1, z0: a, z1: b };
  }
}

function smoothstep(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Builds the heightfield, ground flags, zone masks, wall-walk ownership, stairs and map
 * structures from a raw map definition (TECH_PLAN §5.2). Pure and deterministic.
 */
export function buildMap(def: MapDef, paint?: MapPaint): BuiltMap {
  const N = def.size;
  const cellFlags = new Uint8Array(N * N);
  const zones = new Uint8Array(N * N);
  const wallWalkOwner = new Int16Array(N * N).fill(WALLWALK_NONE);
  /** Structure index occupying each ground cell, -1 = none. */
  const occupancy = new Int16Array(N * N).fill(-1);
  const structures: MapStructureDef[] = [];

  const addStructure = (
    key: string,
    type: MapStructureType,
    rect: Rect,
    cells: number[],
    wallWalk: boolean,
  ): void => {
    const idx = structures.length;
    structures.push({
      key,
      type,
      rect,
      cells,
      height: STRUCTURE_STATS[type].height,
      wallWalk,
      center: rectCenter(rect),
    });
    for (const c of cells) {
      occupancy[c] = idx;
      if (wallWalk) wallWalkOwner[c] = idx;
    }
  };

  // ---- outer wall ----
  const ow = def.outerWall;
  for (const seg of wallRingRects(ow)) {
    if (seg.isGate) {
      addStructure('outer_gate', 'map_gate', seg.rect, rectCells(seg.rect, N), false);
      continue;
    }
    const along = seg.side === 'north' || seg.side === 'south' ? seg.rect.x0 : seg.rect.z0;
    const weak =
      seg.side === ow.weak.side &&
      along >= ow.weak.from &&
      (seg.side === 'north' || seg.side === 'south' ? seg.rect.x1 : seg.rect.z1) <= ow.weak.to;
    addStructure(
      `outer_${seg.side}_${seg.slot}`,
      weak ? 'map_wall_weak' : 'map_wall',
      seg.rect,
      rectCells(seg.rect, N),
      true,
    );
  }

  // ---- bastions: corner-centred wall-walk platforms; solid ground outside the segments ----
  const R = ow.rect;
  const half = def.bastionSize / 2;
  const bastions: Rect[] = [
    [R.x0, R.z0],
    [R.x1, R.z0],
    [R.x0, R.z1],
    [R.x1, R.z1],
  ].map(([cx, cz]) => ({
    x0: (cx as number) - half,
    x1: (cx as number) + half,
    z0: (cz as number) - half,
    z1: (cz as number) + half,
  }));
  for (const b of bastions) {
    for (const c of rectCells(b, N)) {
      wallWalkOwner[c] = WALLWALK_BASTION;
      if (occupancy[c] === -1) cellFlags[c]! |= CellFlag.STATIC_BLOCKED;
    }
  }

  // ---- inner keep ----
  for (const seg of wallRingRects(def.innerWall)) {
    if (seg.isGate) {
      addStructure('inner_gate', 'map_inner_gate', seg.rect, rectCells(seg.rect, N), false);
    } else {
      addStructure(
        `inner_${seg.side}_${seg.slot}`,
        'map_inner_wall',
        seg.rect,
        rectCells(seg.rect, N),
        false,
      );
    }
  }

  // ---- core: cells whose centre lies within the cylinder ----
  {
    const { center, radius } = def.core;
    const rect: Rect = {
      x0: Math.floor(center.x - radius),
      x1: Math.ceil(center.x + radius),
      z0: Math.floor(center.z - radius),
      z1: Math.ceil(center.z + radius),
    };
    const cells: number[] = [];
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        if (Math.hypot(x + 0.5 - center.x, z + 0.5 - center.z) <= radius) cells.push(z * N + x);
      }
    }
    addStructure('core', 'core', rect, cells, false);
  }

  // ---- ground flags ----
  const w = def.moat.width;
  const moatBand: Rect = { x0: R.x0 - w, x1: R.x1 + w, z0: R.z0 - w, z1: R.z1 + w };
  const t = ow.thickness;
  const interior: Rect = { x0: R.x0 + t, x1: R.x1 - t, z0: R.z0 + t, z1: R.z1 - t };
  const routes = Object.values(def.routes);
  const forestHalf = def.forest.corridorWidth / 2;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const c = z * N + x;
      const p = { x: x + 0.5, z: z + 0.5 };
      if (inRect(def.bridge, x, z)) cellFlags[c]! |= CellFlag.BRIDGE;
      if (inRect(def.deployZone, x, z)) cellFlags[c]! |= CellFlag.DEPLOY;
      if (inRect(interior, x, z)) cellFlags[c]! |= CellFlag.INSIDE_OUTER;
      const solid = occupancy[c] !== -1 || (cellFlags[c]! & CellFlag.STATIC_BLOCKED) !== 0;
      if (inRect(moatBand, x, z) && !inRect(R, x, z) && !inRect(def.bridge, x, z) && !solid) {
        cellFlags[c]! |= CellFlag.MOAT;
      }
      if (
        Math.hypot(p.x - def.castleCenter.x, p.z - def.castleCenter.z) >
          def.forest.minDistFromCenter &&
        !inRect(def.deployZone, x, z) &&
        routes.every((r) => distPointPolyline(p, r) > forestHalf)
      ) {
        cellFlags[c]! |= CellFlag.FOREST;
      }
      // A paint layer (MAP_EDITOR_PLAN D1) replaces the terrain bits of the cell.
      if (paint) {
        cellFlags[c] = (cellFlags[c]! & ~TERRAIN_FLAGS) | (paint.cellFlags[c]! & TERRAIN_FLAGS);
      }
    }
  }

  // ---- stairs: ground cell ↔ nearest wall-walk cell ----
  const stairs: StairDef[] = [];
  for (const s of def.stairs) {
    const gx = Math.floor(s.x);
    const gz = Math.floor(s.z);
    const ground = gz * N + gx;
    cellFlags[ground]! |= CellFlag.STAIR;
    let best = -1;
    let bestD = Infinity;
    for (let z = gz - 6; z <= gz + 6; z++) {
      for (let x = gx - 6; x <= gx + 6; x++) {
        if (x < 0 || z < 0 || x >= N || z >= N) continue;
        if (wallWalkOwner[z * N + x] === WALLWALK_NONE) continue;
        const d = Math.hypot(x - gx, z - gz);
        if (d < bestD) {
          bestD = d;
          best = z * N + x;
        }
      }
    }
    if (best < 0) throw new Error(`stair at (${s.x},${s.z}) has no wall-walk nearby`);
    stairs.push({ ground, wall: best });
  }

  // ---- build zones ----
  const bz = def.buildZones;
  const keep = def.innerWall.rect;
  const m = bz.courtyardKeepMargin;
  const keepPlus: Rect = { x0: keep.x0 - m, x1: keep.x1 + m, z0: keep.z0 - m, z1: keep.z1 + m };
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const c = z * N + x;
      const owner = wallWalkOwner[c]!;
      if (owner === WALLWALK_BASTION || (owner >= 0 && structures[owner]!.wallWalk)) {
        zones[c]! |= Zone.WALL;
      }
      const f = cellFlags[c]!;
      const freeGround =
        occupancy[c] === -1 && (f & (CellFlag.STATIC_BLOCKED | CellFlag.MOAT)) === 0;
      if (!freeGround) continue;
      if (inRect(bz.foregate, x, z)) zones[c]! |= Zone.FOREGATE;
      const p = { x: x + 0.5, z: z + 0.5 };
      if ((f & CellFlag.FOREST) !== 0) {
        zones[c]! |= Zone.FOREST;
        if (
          Math.hypot(p.x - def.castleCenter.x, p.z - def.castleCenter.z) <=
          def.forest.minDistFromCenter + def.attBelt.width
        ) {
          zones[c]! |= Zone.ATT_BELT;
        }
      }
      const dHill = Math.hypot(p.x - def.hill.center.x, p.z - def.hill.center.z);
      if (
        inRect(def.attBase.rect, x, z) &&
        dHill > def.hill.radius &&
        (def.attBase.routeClearance <= 0 ||
          routes.every((r) => distPointPolyline(p, r) > def.attBase.routeClearance))
      ) {
        zones[c]! |= Zone.ATT_BASE;
        cellFlags[c]! &= ~CellFlag.FOREST; // the camp is cleared of trees
      }
      const hillH = def.hill.height * smoothstep(1 - dHill / def.hill.radius);
      const onHill = dHill < def.hill.radius;
      const lowSlope =
        onHill &&
        hillH < def.attForward.hillMaxHeight &&
        routes.every((r) => distPointPolyline(p, r) > forestHalf);
      const forwardForest =
        inRect(def.attForward.rect, x, z) && (f & CellFlag.FOREST) !== 0 && !onHill;
      if (forwardForest || lowSlope) {
        zones[c]! |= Zone.ATT_FORWARD;
      }
      if ((f & CellFlag.INSIDE_OUTER) !== 0 && !inRect(keepPlus, x, z) && !(f & CellFlag.STAIR)) {
        zones[c]! |= Zone.COURTYARD;
      }
      if (
        inRect(bz.core, x, z) &&
        Math.hypot(x + 0.5 - def.core.center.x, z + 0.5 - def.core.center.z) > bz.coreClearance
      ) {
        zones[c]! |= Zone.CORE;
      }
    }
  }

  // ---- heightfield: hill (smoothstep) and moat floor ----
  const V = N + 1;
  const heights = new Float32Array(V * V);
  const isMoat = (x: number, z: number): boolean =>
    x >= 0 && z >= 0 && x < N && z < N && (cellFlags[z * N + x]! & CellFlag.MOAT) !== 0;
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < V; i++) {
      const d = Math.hypot(i - def.hill.center.x, j - def.hill.center.z);
      let h = def.hill.height * smoothstep(1 - d / def.hill.radius);
      if (isMoat(i - 1, j - 1) && isMoat(i, j - 1) && isMoat(i - 1, j) && isMoat(i, j)) {
        h = def.moat.depthY;
      }
      heights[j * V + i] = h;
    }
  }
  if (paint) heights.set(paint.heights);

  return {
    def,
    size: N,
    heights,
    cellFlags,
    zones,
    wallWalkOwner,
    wallWalkHeight: ow.height,
    structures,
    stairs,
    bastions,
  };
}

/** Bilinear terrain height at a world position. */
export function sampleHeight(map: BuiltMap, x: number, z: number): number {
  const N = map.size;
  const V = N + 1;
  const cx = x < 0 ? 0 : x > N ? N : x;
  const cz = z < 0 ? 0 : z > N ? N : z;
  const i = Math.min(Math.floor(cx), N - 1);
  const j = Math.min(Math.floor(cz), N - 1);
  const fx = cx - i;
  const fz = cz - j;
  const h = map.heights;
  const h00 = h[j * V + i]!;
  const h10 = h[j * V + i + 1]!;
  const h01 = h[(j + 1) * V + i]!;
  const h11 = h[(j + 1) * V + i + 1]!;
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}

/** Cell index of a world position (clamped to the map). */
export function cellIndexAt(size: number, x: number, z: number): number {
  const cx = Math.min(size - 1, Math.max(0, Math.floor(x)));
  const cz = Math.min(size - 1, Math.max(0, Math.floor(z)));
  return cz * size + cx;
}
