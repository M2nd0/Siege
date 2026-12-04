import { MOVEMENT, UNIT_STATS as UNIT_STATS_LIVE, type MovePhysics } from '@siege/shared';

const UNIT_STATS = UNIT_STATS_LIVE;
const MOVEMENT_PHYSICS = MOVEMENT.physics;
const PUSH_BASE = MOVEMENT.pushIdleBase;
const PUSH_BONUS = MOVEMENT.pushIdleMassBonus;
/** Overlaps below this (m) count as settled: relaxation stops early. */
const SETTLED_OVERLAP = 0.01;
/** A mover this many times heavier than the unit it pushes is not stopped by walls behind it. */
const HEAVY_RATIO = 4;
/** Sideways bias of the push between friendly units walking against each other (M10). */
const LANE_PUSH = MOVEMENT.lanePush;
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';

/**
 * Pushes a unit's circle out of every cell that is blocked for it (unwalkable on its layer,
 * or a structure that blocks its side). Units slide along walls (TECH_PLAN §5.3).
 */
export function resolveStatic(world: World, u: UnitEntity): void {
  const nav = world.nav;
  const N = nav.size;
  const r = u.radius;
  const off = u.layer * nav.n;
  let x = u.pos.x;
  let z = u.pos.z;
  const cx0 = Math.floor(x - r);
  const cx1 = Math.floor(x + r);
  const cz0 = Math.floor(z - r);
  const cz1 = Math.floor(z + r);
  for (let cz = cz0; cz <= cz1; cz++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cz < 0 || cx >= N || cz >= N) continue;
      if (nav.isOpen(off + cz * N + cx, u.side)) continue;
      const qx = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
      const qz = z < cz ? cz : z > cz + 1 ? cz + 1 : z;
      const dx = x - qx;
      const dz = z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const k = (r - d) / d;
        x += dx * k;
        z += dz * k;
      } else {
        // Centre inside the cell: leave through the nearest face.
        const l = x - cx;
        const rr = cx + 1 - x;
        const t = z - cz;
        const b = cz + 1 - z;
        const m = Math.min(l, rr, t, b);
        if (m === l) x = cx - r;
        else if (m === rr) x = cx + 1 + r;
        else if (m === t) z = cz - r;
        else z = cz + 1 + r;
      }
    }
  }
  u.pos.x = x < r ? r : x > N - r ? N - r : x;
  u.pos.z = z < r ? r : z > N - r ? N - r : z;
}

const MOVING_MODES = new Set(['goal', 'path', 'route', 'flow']);

/** A unit that is walking (not just standing in a movement mode while blocked). */
function isMover(u: UnitEntity): boolean {
  return MOVING_MODES.has(u.move.mode) && u.vel.x * u.vel.x + u.vel.z * u.vel.z > 0.09;
}

/**
 * 1 = hold position, 2 = attacking, 0 = free. Neither is pushed (M4). A wave unit that waits
 * in `hold` is the wave controller pausing it, not the player's Hold Position stance.
 */
function immovableKind(u: UnitEntity): number {
  if (u.move.mode === 'hold' && u.waveId === 0) return 1;
  if (u.combat.windupEndTick >= 0) return 2;
  return u.combat.targetId !== 0 && u.vel.x === 0 && u.vel.z === 0 ? 2 : 0;
}

/** M4: pushed units never end up inside walls or off the grid. */
function canStand(world: World, u: UnitEntity, x: number, z: number): boolean {
  const nav = world.nav;
  const r = u.radius * 0.9;
  const probe = (px: number, pz: number): boolean =>
    px >= 0 &&
    pz >= 0 &&
    px < nav.size &&
    pz < nav.size &&
    nav.isOpen(nav.nodeAt(u.layer, px, pz), u.side);
  return probe(x, z) && probe(x + r, z) && probe(x - r, z) && probe(x, z + r) && probe(x, z - r);
}

/**
 * One pass of pairwise circle separation using the spatial hash (M3, M4). Equal units share a
 * push by mass; a walking unit pushes idle units of lower or equal push priority out of its way
 * (they take most of the push and then stay put); hold-position and attacking units are never
 * pushed; a pushed unit is not moved into a wall.
 */
export function separate(world: World): number {
  const units = world.units;
  const grid = world.grid;
  const n = units.length;
  const phys: MovePhysics[] = new Array(n);
  const mover = new Uint8Array(n);
  const fixed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    phys[i] = MOVEMENT_PHYSICS[UNIT_STATS[u.type].size];
    mover[i] = isMover(u) ? 1 : 0;
    fixed[i] = immovableKind(u);
  }
  let applied = 0;
  let maxR = 0;
  for (let i = 0; i < n; i++) if (units[i]!.radius > maxR) maxR = units[i]!.radius;
  for (let i = 0; i < n; i++) {
    const a = units[i]!;
    if (!a.alive || a.move.link) continue;
    const pa = phys[i]!;
    const aMoves = mover[i] === 1;
    const aKind = fixed[i]!;
    grid.query(a.pos.x, a.pos.z, a.radius + maxR, (j, b) => {
      if (j <= i || !b.alive || b.move.link || b.layer !== a.layer) return;
      const minD = a.radius + b.radius;
      let dx = a.pos.x - b.pos.x;
      let dz = a.pos.z - b.pos.z;
      let d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) return;
      if (d2 < 1e-12) {
        const ang = world.rng.next() * Math.PI * 2;
        dx = Math.cos(ang) * 1e-3;
        dz = Math.sin(ang) * 1e-3;
        d2 = dx * dx + dz * dz;
      }
      const d = Math.sqrt(d2);
      const overlap = minD - d;
      const pb = phys[j]!;
      const bMoves = mover[j] === 1;
      // A stuck unit passes through standing units of its own side (ghosting), never through
      // walking ones: those are a queue, not a wedge.
      if (
        a.side === b.side &&
        ((!bMoves && world.tick < a.move.prog.ghostUntil) ||
          (!aMoves && world.tick < b.move.prog.ghostUntil))
      )
        return;
      // Attacking units hold their ground against equals, but a unit 4x heavier (tower, ram)
      // still shoves them: its own attackers must not wall it in. Hold position never yields.
      const aFixed = aKind === 1 || (aKind === 2 && pb.mass < HEAVY_RATIO * pa.mass);
      const bFixed = fixed[j] === 1 || (fixed[j] === 2 && pa.mass < HEAVY_RATIO * pb.mass);
      // Share of the overlap that `a` moves; `b` moves the rest.
      let wa = pb.mass / (pa.mass + pb.mass);
      if (aFixed !== bFixed) wa = aFixed ? 0 : 1;
      else if (!aFixed) {
        if (aMoves && !bMoves && pb.pushPriority <= pa.pushPriority) {
          wa = 1 - (PUSH_BASE + (PUSH_BONUS * pa.mass) / (pa.mass + pb.mass));
        } else if (bMoves && !aMoves && pa.pushPriority <= pb.pushPriority) {
          wa = PUSH_BASE + (PUSH_BONUS * pb.mass) / (pa.mass + pb.mass);
        }
      }
      let nx = dx / d;
      let nz = dz / d;
      let bx = nx;
      let bz = nz;
      if (aMoves && bMoves && a.side === b.side) {
        // Friendly units walking against each other pass on their right-hand sides (lanes)
        // instead of locking head-on (M10).
        const va = Math.hypot(a.vel.x, a.vel.z);
        const vb = Math.hypot(b.vel.x, b.vel.z);
        if (a.vel.x * b.vel.x + a.vel.z * b.vel.z < -0.3 * va * vb) {
          let ax = nx + (a.vel.z / va) * LANE_PUSH;
          let az = nz - (a.vel.x / va) * LANE_PUSH;
          const al = Math.hypot(ax, az);
          ax /= al;
          az /= al;
          let cx = nx - (b.vel.z / vb) * LANE_PUSH;
          let cz = nz + (b.vel.x / vb) * LANE_PUSH;
          const cl = Math.hypot(cx, cz);
          cx /= cl;
          cz /= cl;
          nx = ax;
          nz = az;
          bx = cx;
          bz = cz;
        }
      }
      let moveA = overlap * wa;
      let moveB = overlap * (1 - wa);
      // The pushed unit must not be shoved into a wall: the pusher takes that share instead.
      // Much heavier movers (towers, rams, trolls) squeeze past a unit that has no room left
      // (it is pushed out of the wall again by the static pass) instead of being stopped by it.
      if (
        moveA > 0 &&
        pb.mass < HEAVY_RATIO * pa.mass &&
        !canStand(world, a, a.pos.x + nx * moveA, a.pos.z + nz * moveA)
      ) {
        moveB += moveA;
        moveA = 0;
      }
      if (
        moveB > 0 &&
        pa.mass < HEAVY_RATIO * pb.mass &&
        !canStand(world, b, b.pos.x - bx * moveB, b.pos.z - bz * moveB)
      ) {
        moveA += moveB;
        moveB = 0;
      }
      a.pos.x += nx * moveA;
      a.pos.z += nz * moveA;
      b.pos.x -= bx * moveB;
      b.pos.z -= bz * moveB;
      if (overlap > SETTLED_OVERLAP) applied++;
    });
  }
  // Heroes push friendly units aside and are not moved by them. Enemy units are obstacles for
  // the hero capsule instead (hero controller), so a hero cannot shove through an enemy line.
  for (const h of world.heroList) {
    if (!h.alive || h.body.climb) continue;
    grid.query(h.pos.x, h.pos.z, h.radius + 3.5, (_j, u) => {
      if (!u.alive || u.side !== h.side || u.move.link || u.layer !== h.layer) return;
      const minD = h.radius + u.radius;
      let dx = u.pos.x - h.pos.x;
      let dz = u.pos.z - h.pos.z;
      let d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) return;
      if (d2 < 1e-12) {
        const ang = world.rng.next() * Math.PI * 2;
        dx = Math.cos(ang) * 1e-3;
        dz = Math.sin(ang) * 1e-3;
        d2 = dx * dx + dz * dz;
      }
      const d = Math.sqrt(d2);
      u.pos.x = h.pos.x + (dx / d) * minD;
      u.pos.z = h.pos.z + (dz / d) * minD;
    });
  }
  return applied;
}
