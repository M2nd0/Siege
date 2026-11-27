import { CellFlag, LADDER, SIEGE_TOWER, WAVES, type EntityId, type Vec2 } from '@siege/shared';
import type { NavLink } from '../nav/grid';
import { createStructure } from '../structures/structures';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';

/**
 * Ladders and siege towers (TECH_PLAN §5.6): climb links from outside the moat onto the
 * wall-walk of an outer wall segment. Ladders and ramps are attacker-only and
 * capacity-limited; destroying the ladder or tower removes its links (units on them fall).
 */

interface SegmentFrame {
  /** Outward normal of the wall side. */
  nx: number;
  nz: number;
  /** Point on the outer face at the segment's middle. */
  face: Vec2;
}

export function isOuterSegment(s: StructureEntity): boolean {
  return (s.type === 'map_wall' || s.type === 'map_wall_weak') && s.wallWalk;
}

function frame(world: World, s: StructureEntity): SegmentFrame {
  const R = world.map.def.outerWall.rect;
  const r = s.rect;
  const mx = (r.x0 + r.x1) / 2;
  const mz = (r.z0 + r.z1) / 2;
  if (r.x0 === R.x0) return { nx: -1, nz: 0, face: { x: R.x0, z: mz } };
  if (r.x1 === R.x1) return { nx: 1, nz: 0, face: { x: R.x1, z: mz } };
  if (r.z0 === R.z0) return { nx: 0, nz: -1, face: { x: mx, z: R.z0 } };
  return { nx: 0, nz: 1, face: { x: mx, z: R.z1 } };
}

const cellAt = (world: World, x: number, z: number): number =>
  Math.floor(z) * world.map.size + Math.floor(x);

/** Wall-walk cell on top of the segment, at its outer half. */
function topCell(world: World, f: SegmentFrame): number {
  return cellAt(world, f.face.x - f.nx * 0.5, f.face.z - f.nz * 0.5);
}

function groundOk(world: World, cell: number): boolean {
  const f = world.map.cellFlags[cell]!;
  return world.nav.isOpen(cell, 'ATT') && (f & CellFlag.MOAT) === 0;
}

export interface LadderSpot {
  /** Ground cell just outside the moat (link start, where the bearer stands). */
  bottom: number;
  /** Wall-walk cell (layer-local index). */
  top: number;
}

export function ladderSpot(world: World, seg: StructureEntity): LadderSpot | null {
  const f = frame(world, seg);
  const w = world.map.def.moat.width;
  const bottom = cellAt(world, f.face.x + f.nx * (w + 0.5), f.face.z + f.nz * (w + 0.5));
  const top = topCell(world, f);
  if (!groundOk(world, bottom) || world.nav.walkable[world.nav.n + top] !== 1) return null;
  return { bottom, top };
}

export interface DockSpot {
  /** Tower centre touching the moat edge. */
  center: Vec2;
  /** Ramp entry ground cell behind the tower. */
  entry: number;
  top: number;
}

export function dockSpot(world: World, seg: StructureEntity, radius: number): DockSpot | null {
  const f = frame(world, seg);
  const d = world.map.def.moat.width + radius + SIEGE_TOWER.dockGap;
  const center = { x: f.face.x + f.nx * d, z: f.face.z + f.nz * d };
  const e = d + SIEGE_TOWER.rampEntryOffset;
  const entry = cellAt(world, f.face.x + f.nx * e, f.face.z + f.nz * e);
  const top = topCell(world, f);
  if (!groundOk(world, cellAt(world, center.x, center.z)) || !groundOk(world, entry)) return null;
  if (world.nav.walkable[world.nav.n + top] !== 1) return null;
  return { center, entry, top };
}

/** Segments already taken by a ladder, a docked tower, or a unit heading there. */
function segmentsInUse(world: World, except: EntityId): Set<number> {
  const used = new Set<number>();
  for (const e of world.entities.values()) {
    if (!e.alive || e.id === except) continue;
    if (e.kind === 'Structure' && e.type === 'ladder') used.add(e.attachedTo);
    else if (e.kind === 'Unit' && e.wv.segmentId) used.add(e.wv.segmentId);
  }
  return used;
}

/**
 * Picks an intact outer wall segment for a ladder or a dock: minimises the distance from the
 * unit plus the distance from the segment to `goal` (the wave target), skipping segments in
 * use and segments without a valid spot. `prefer` (an explicit wave target) wins if usable.
 */
export function pickSegment(
  world: World,
  u: UnitEntity,
  goal: Vec2,
  prefer: EntityId | 0,
  dock: boolean,
): StructureEntity | null {
  const used = segmentsInUse(world, u.id);
  const usable = (s: StructureEntity): boolean =>
    isOuterSegment(s) &&
    s.alive &&
    !s.rubble &&
    !used.has(s.id) &&
    (dock ? dockSpot(world, s, u.radius) : ladderSpot(world, s)) !== null;
  const pref = prefer ? world.entities.get(prefer) : undefined;
  if (pref && pref.kind === 'Structure' && usable(pref)) return pref;
  let best: StructureEntity | null = null;
  let bestScore = Infinity;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || !usable(e)) continue;
    const score =
      Math.hypot(e.pos.x - u.pos.x, e.pos.z - u.pos.z) +
      (dock ? Math.hypot(e.pos.x - goal.x, e.pos.z - goal.z) : 0);
    if (score < bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}

function addClimbLinks(
  world: World,
  bottom: number,
  top: number,
  kind: 'ladder' | 'ramp',
  perSec: number,
  ownerId: EntityId,
): void {
  const nav = world.nav;
  const opts = { attOnly: true, capacityPerSec: perSec, ownerId };
  nav.addLink(bottom, nav.n + top, kind, opts);
  nav.addLink(nav.n + top, bottom, kind, opts);
}

/** Creates the ladder structure leaning on `seg` and its climb links. */
export function createLadder(world: World, seg: StructureEntity): StructureEntity | null {
  const spot = ladderSpot(world, seg);
  if (!spot) return null;
  const N = world.map.size;
  const bx = spot.bottom % N;
  const bz = Math.floor(spot.bottom / N);
  const tx = spot.top % N;
  const tz = Math.floor(spot.top / N);
  const rect = {
    x0: Math.min(bx, tx),
    x1: Math.max(bx, tx) + 1,
    z0: Math.min(bz, tz),
    z1: Math.max(bz, tz) + 1,
  };
  const ladder = createStructure(world, 'ladder', 'ATT', [], rect, {
    rot: Math.atan2(tx - bx, tz - bz),
  });
  ladder.attachedTo = seg.id;
  addClimbLinks(world, spot.bottom, spot.top, 'ladder', LADDER.throughput, ladder.id);
  world.events.push({ t: 'ladder_placed', id: ladder.id, segmentId: seg.id });
  return ladder;
}

/** Docks a siege tower at `seg`: ramp links with 2 units/s throughput. */
export function dockTower(world: World, tower: UnitEntity, seg: StructureEntity): boolean {
  const spot = dockSpot(world, seg, tower.radius);
  if (!spot) return false;
  addClimbLinks(world, spot.entry, spot.top, 'ramp', SIEGE_TOWER.rampThroughput, tower.id);
  world.events.push({ t: 'tower_docked', id: tower.id, segmentId: seg.id });
  return true;
}

/** Up-links (ground → wall-walk) of alive ladders and docked towers. */
export function climbLinks(world: World): NavLink[] {
  const nav = world.nav;
  const out: NavLink[] = [];
  for (const l of nav.links) {
    if (l && (l.kind === 'ladder' || l.kind === 'ramp') && nav.layerOf(l.from) === 0) out.push(l);
  }
  return out;
}

/** The nearest climb up-link to a unit within `climbSearchRadius`, or null. */
export function nearestClimbLink(world: World, u: UnitEntity): NavLink | null {
  const nav = world.nav;
  let best: NavLink | null = null;
  let bestD: number = WAVES.climbSearchRadius;
  for (const l of climbLinks(world)) {
    const d = Math.hypot(nav.centerX(l.from) - u.pos.x, nav.centerZ(l.from) - u.pos.z);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

/** Ground node of the stair nearest to (x, z). */
export function nearestStairGround(world: World, x: number, z: number): number {
  const N = world.map.size;
  let best = world.map.stairs[0]!.ground;
  let bestD = Infinity;
  for (const s of world.map.stairs) {
    const d = Math.hypot((s.wall % N) + 0.5 - x, Math.floor(s.wall / N) + 0.5 - z);
    if (d < bestD) {
      bestD = d;
      best = s.ground;
    }
  }
  return best;
}
