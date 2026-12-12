import { MOVEMENT as MOVEMENT_LIVE, UNIT_STATS as UNIT_STATS_LIVE, yawOf } from '@siege/shared';

// Hoisted once: reading through the package re-export getter in hot loops is measurably slow.
const MOVEMENT = MOVEMENT_LIVE;
const UNIT_STATS = UNIT_STATS_LIVE;
import type { BlockCause, UnitEntity } from '../world/entities';
import { emit, type World } from '../world/world';
import { GF_DX, GF_DZ, type GoalField } from '../nav/goalFields';
import { TICK_DT } from '../time';
import { hexSpots } from './groupOrder';

interface V {
  x: number;
  z: number;
}
const ZERO: V = { x: 0, z: 0 };

export function physOf(u: UnitEntity): (typeof MOVEMENT.physics)[keyof typeof MOVEMENT.physics] {
  return MOVEMENT.physics[UNIT_STATS[u.type].size];
}

/** M2: samples the segment with a disc of radius r against the open-cell mask. */
function lineClear(
  free: Uint8Array,
  N: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  r: number,
): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return true;
  const ux = dx / len;
  const uz = dz / len;
  const px = -uz * r;
  const pz = ux * r;
  const steps = Math.max(1, Math.ceil(len / MOVEMENT.losStep));
  for (let i = 1; i <= steps; i++) {
    const t = (i / steps) * len;
    const x = x0 + ux * t;
    const z = z0 + uz * t;
    if (!cellFree(free, N, x, z)) return false;
    if (!cellFree(free, N, x + px, z + pz)) return false;
    if (!cellFree(free, N, x - px, z - pz)) return false;
  }
  return true;
}

function cellFree(free: Uint8Array, N: number, x: number, z: number): boolean {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= N || cz >= N) return false;
  return free[cz * N + cx] === 1;
}

/** Ends the order (M8 `blocked`, arrival `done`) and tells the owner (O4). */
export function endGoal(
  world: World,
  u: UnitEntity,
  result: 'done' | 'blocked',
  cause: BlockCause = 'other',
): void {
  const m = u.move;
  m.mode = 'idle';
  m.goal = null;
  m.ended = result;
  m.prog.fails = 0;
  if (result === 'blocked') {
    m.blockCause = cause;
    m.lastBlockedTick = world.tick;
    world.blockedLog.push({ tick: world.tick, id: u.id, x: u.pos.x, z: u.pos.z });
    if (world.blockedLog.length > 20) world.blockedLog.shift();
  }
  // A unit with a queue reports through the queue (it knows the order id and kind, O4).
  if (u.orders.length === 0) {
    emit(world, {
      t: 'order_result',
      id: u.id,
      side: u.side,
      result,
      ...(result === 'blocked' ? { cause } : {}),
      orderId: 0,
      kind: 'move',
      x: u.pos.x,
      z: u.pos.z,
    });
  }
}

function field(world: World, u: UnitEntity): { f: GoalField; rf: GoalField | null } {
  const fs = world.goalFields;
  const f = fs.get(u.side, u.move.goal!.cell, world.tick);
  return { f, rf: fs.readable(f) };
}

/** True when another unit that is not walking stands on the point (a taken slot, M5). */
function occupied(world: World, self: UnitEntity, x: number, z: number, strict: boolean): boolean {
  let hit = false;
  world.grid.query(x, z, self.radius + 3, (_i, b) => {
    if (hit || b === self || !b.alive || b.layer !== self.layer) return;
    if (strict && (b.move.mode === 'goal' || b.move.mode === 'path')) return;
    const d = Math.hypot(b.pos.x - x, b.pos.z - z);
    if (d < MOVEMENT.slotTakenFactor * (b.radius + self.radius)) hit = true;
  });
  return hit;
}

/** M8 sidestep side: the lateral side with fewer neighbours. */
function freerSide(world: World, u: UnitEntity, dx: number, dz: number): number {
  let left = 0;
  let right = 0;
  world.grid.query(u.pos.x, u.pos.z, 3, (_i, b) => {
    if (b === u || !b.alive) return;
    const rx = b.pos.x - u.pos.x;
    const rz = b.pos.z - u.pos.z;
    if (rx * rx + rz * rz > 9) return;
    const side = rx * -dz + rz * dx;
    if (side > 0) left++;
    else right++;
  });
  return left < right ? 1 : left > right ? -1 : u.id % 2 === 0 ? 1 : -1;
}

function rotate(dx: number, dz: number, ang: number): V {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** M8 step 2: pick the first free heading around `dir`, treating nearby units as obstacles. */
function avoidHeading(world: World, u: UnitEntity, dx: number, dz: number, free: Uint8Array): V {
  const N = world.nav.size;
  const first = u.move.prog.side;
  const offs = [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1];
  for (const o of offs) {
    const ang = o * first;
    const d = rotate(dx, dz, ang);
    const px = u.pos.x + d.x * 1.3;
    const pz = u.pos.z + d.z * 1.3;
    if (!lineClear(free, N, u.pos.x, u.pos.z, px, pz, u.radius)) continue;
    let blocked = false;
    world.grid.query(px, pz, u.radius + 2, (_i, b) => {
      if (blocked || b === u || !b.alive || b.layer !== u.layer) return;
      if (Math.hypot(b.pos.x - px, b.pos.z - pz) < b.radius + u.radius * 0.9) blocked = true;
    });
    if (!blocked) return d;
  }
  return { x: dx, z: dz };
}

/**
 * True when `b` will not give way to the walking unit `u`: an enemy, Hold Position, a unit
 * that is attacking, or a standing unit `u` may not push (higher push priority). Walking units
 * are left to the follow / lane rules.
 */
function wontYield(u: UnitEntity, b: UnitEntity): boolean {
  if (b.side !== u.side) return true;
  const bm = b.move.mode;
  const walking =
    (bm === 'goal' || bm === 'path' || bm === 'route' || bm === 'flow') &&
    b.vel.x * b.vel.x + b.vel.z * b.vel.z > 0.09;
  if (walking) return false;
  if (bm === 'hold' && b.waveId === 0) return true;
  if (b.combat.windupEndTick >= 0) return true;
  if (b.combat.targetId !== 0 && b.vel.x === 0 && b.vel.z === 0) return true;
  return physOf(b).pushPriority > physOf(u).pushPriority;
}

/** Units that will not give way on the segment of length `len` ahead along (hx, hz). */
function blockersAhead(
  world: World,
  u: UnitEntity,
  hx: number,
  hz: number,
  len: number,
): UnitEntity[] {
  const out: UnitEntity[] = [];
  const mx = u.pos.x + hx * len * 0.5;
  const mz = u.pos.z + hz * len * 0.5;
  world.grid.query(mx, mz, len * 0.5 + u.radius + 2, (_i, b) => {
    if (b === u || !b.alive || b.layer !== u.layer || b.move.link) return;
    const rx = b.pos.x - u.pos.x;
    const rz = b.pos.z - u.pos.z;
    const along = rx * hx + rz * hz;
    if (along <= 0 || along > len + b.radius) return;
    const lat = Math.abs(rx * -hz + rz * hx);
    if (lat >= b.radius + u.radius * 0.9) return;
    if (wontYield(u, b)) out.push(b);
  });
  return out;
}

/**
 * Detour round units that will not give way (see `MOVEMENT.detourLookahead`): the group of
 * such units on the way ahead along (dx, dz), and a point beyond its edge on the side with the
 * shorter way round that the unit can walk to in a straight line. Null when the way is clear.
 */
function detourPoint(
  world: World,
  u: UnitEntity,
  dx: number,
  dz: number,
  free: Uint8Array,
): V | null {
  const first = blockersAhead(world, u, dx, dz, MOVEMENT.detourLookahead);
  if (first.length === 0) return null;
  // The whole group: blockers standing closer together than this unit can pass between.
  const group = new Set<UnitEntity>(first);
  const queue = [...first];
  while (queue.length > 0 && group.size < MOVEMENT.detourMaxUnits) {
    const a = queue.pop()!;
    world.grid.query(a.pos.x, a.pos.z, a.radius + 2 * u.radius + 2, (_i, b) => {
      if (group.has(b) || b === u || !b.alive || b.layer !== u.layer || b.move.link) return;
      const gap = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) - a.radius - b.radius;
      if (gap >= 2 * u.radius + 0.1 || !wontYield(u, b)) return;
      group.add(b);
      queue.push(b);
    });
  }
  // Extent of the group across the heading (left > 0), and where along it the edges are.
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minAt = 0;
  let maxAt = 0;
  for (const b of group) {
    const rx = b.pos.x - u.pos.x;
    const rz = b.pos.z - u.pos.z;
    const lat = rx * -dz + rz * dx;
    const along = rx * dx + rz * dz;
    if (lat - b.radius < minLat) {
      minLat = lat - b.radius;
      minAt = along;
    }
    if (lat + b.radius > maxLat) {
      maxLat = lat + b.radius;
      maxAt = along;
    }
  }
  const off = u.radius + MOVEMENT.detourMargin;
  const left = { lat: maxLat + off, along: Math.max(0, maxAt) };
  const right = { lat: minLat - off, along: Math.max(0, minAt) };
  const sides = Math.abs(left.lat) <= Math.abs(right.lat) ? [left, right] : [right, left];
  const N = world.nav.size;
  for (const s of sides) {
    const px = u.pos.x + dx * s.along + -dz * s.lat;
    const pz = u.pos.z + dz * s.along + dx * s.lat;
    if (!lineClear(free, N, u.pos.x, u.pos.z, px, pz, u.radius * 0.8)) continue;
    return { x: px, z: pz };
  }
  return null;
}

/**
 * Desired velocity of a unit on a goal-field order (M1, M2, M5, M7, M8, M10). Returns zero
 * when it waits for its field or has just finished the order.
 */
export function steerGoal(world: World, u: UnitEntity, speed: number): V {
  const m = u.move;
  const g = m.goal;
  if (!g) {
    m.mode = 'idle';
    return ZERO;
  }
  const now = world.tick;
  const N = world.nav.size;
  const phys = physOf(u);
  let sx = g.sx;
  let sz = g.sz;
  let dist = Math.hypot(sx - u.pos.x, sz - u.pos.z);

  // M5: the slot was taken by a stopped unit: use the nearest free spot (within 6 m) and finish.
  if (dist < 2.2 && occupied(world, u, sx, sz, true)) {
    if (g.relocs >= 3) {
      endGoal(world, u, 'done');
      return ZERO;
    }
    const label = world.navq.components(u.side)[Math.floor(u.pos.z) * N + Math.floor(u.pos.x)] ?? 0;
    const spots = hexSpots(world, u.side, label, sx, sz, 12, u.radius, (x, z) =>
      occupied(world, u, x, z, false),
    ).filter((p) => Math.hypot(p.x - sx, p.z - sz) <= MOVEMENT.freeSpotRadius);
    if (spots.length === 0) {
      endGoal(world, u, 'done');
      return ZERO;
    }
    spots.sort(
      (a, b) => Math.hypot(a.x - u.pos.x, a.z - u.pos.z) - Math.hypot(b.x - u.pos.x, b.z - u.pos.z),
    );
    g.sx = sx = spots[0]!.x;
    g.sz = sz = spots[0]!.z;
    g.relocs++;
    dist = Math.hypot(sx - u.pos.x, sz - u.pos.z);
  }
  if (dist <= MOVEMENT.arriveDist) {
    endGoal(world, u, 'done');
    return ZERO;
  }

  const { rf } = field(world, u);
  let free: Uint8Array | null = rf ? rf.mask.free : null;
  if (!free) free = world.navq.mask(u.side).free;

  // ---- M8 progress ladder
  const p = m.prog;
  if (now - p.tick >= MOVEMENT.stuckWindowTicks && u.combat.targetId !== 0) {
    // Standing to fight is not being stuck (Fight orders pause the walk for the engagement).
    p.x = u.pos.x;
    p.z = u.pos.z;
    p.tick = now;
    p.fails = 0;
  } else if (now - p.tick >= MOVEMENT.stuckWindowTicks) {
    // Progress counts towards where the unit is heading: back-and-forth jitter is not progress.
    const detour = now < p.dodgeUntil;
    const hx = (detour ? p.dodgeX : g.aimTick >= 0 ? g.ax : sx) - u.pos.x;
    const hz = (detour ? p.dodgeZ : g.aimTick >= 0 ? g.az : sz) - u.pos.z;
    const hl = Math.hypot(hx, hz) || 1;
    const moved = Math.max(0, ((u.pos.x - p.x) * hx + (u.pos.z - p.z) * hz) / hl);
    const seconds = (now - p.tick) * TICK_DT;
    const expected = Math.min(speed * seconds, Math.max(0, dist - MOVEMENT.arriveDist));
    const waiting = g.waitSince >= 0;
    // Queue recognition (U4): a unit waiting behind units that are walking, attacking or
    // passing a gate/link is queued, not stuck. The unit ahead counts if it moves itself or
    // inherited fresh movement from further ahead (`flowSrc`); two units that only wait for
    // each other inherit nothing new, so their source goes stale and the ladder applies.
    const need = MOVEMENT.stuckMinProgress * expected;
    const ddx = sx - u.pos.x;
    const ddz = sz - u.pos.z;
    let src = -1e9;
    if (!waiting && dist > MOVEMENT.arriveDist && moved < need) {
      const fresh = now - 2 * MOVEMENT.stuckWindowTicks;
      world.grid.query(u.pos.x, u.pos.z, MOVEMENT.queueFollowDist + 1, (_i, b) => {
        if (b === u || !b.alive || b.layer !== u.layer || b.side !== u.side) return;
        const rx = b.pos.x - u.pos.x;
        const rz = b.pos.z - u.pos.z;
        if (rx * ddx + rz * ddz <= 0) return;
        if (rx * rx + rz * rz > (MOVEMENT.queueFollowDist + b.radius) ** 2) return;
        let s = -1e9;
        const bm = b.move.mode;
        if (b.move.link || b.combat.targetId !== 0 || now - b.combat.lastAttackTick < 20) s = now;
        else if (bm === 'goal') s = b.move.prog.flowSrc;
        else if (bm !== 'idle' && bm !== 'hold' && Math.hypot(b.vel.x, b.vel.z) >= 0.2) s = now;
        if (s >= fresh && s > src) src = s;
      });
    }
    const queued = src > -1e9;
    if (moved >= need) p.flowSrc = now;
    else if (queued) p.flowSrc = src;
    // A slow-turning machine still turning on the spot towards its heading (a ram needs ~1 s
    // for a U-turn) is manoeuvring, not stuck. Quick turners never get this grace.
    let turnDiff = Math.atan2(hx, hz) - u.rot;
    turnDiff = Math.abs(Math.atan2(Math.sin(turnDiff), Math.cos(turnDiff)));
    const turning = turnDiff / physOf(u).turnRate > MOVEMENT.stuckTurnGraceSec;
    const failed = !waiting && !turning && dist > MOVEMENT.arriveDist && moved < need;
    p.x = u.pos.x;
    p.z = u.pos.z;
    p.tick = now;
    // Pressed against the crowd a few metres short of its slot: that is as close as it gets.
    if (failed && dist <= MOVEMENT.closeEnoughDist) {
      endGoal(world, u, 'done');
      return ZERO;
    }
    if (failed) {
      p.fails++;
      if (p.fails >= MOVEMENT.stuckBlockedAt && queued) {
        // Queued: keep the sidestep / avoidance ladder going, but never end `blocked`.
        p.fails = MOVEMENT.stuckSidestepAt - 1;
        m.queued = true;
      } else if (p.fails >= MOVEMENT.stuckBlockedAt) {
        // M5: stalled among the group inside the order's destination area: arrived there.
        const o = u.orders[0];
        if (o && Math.hypot(o.x - u.pos.x, o.z - u.pos.z) <= MOVEMENT.freeSpotRadius) {
          endGoal(world, u, 'done');
          return ZERO;
        }
        endGoal(world, u, 'blocked', stuckCause(world, u, free));
        return ZERO;
      }
      if (p.fails === MOVEMENT.stuckSidestepAt) {
        p.side = freerSide(world, u, sx - u.pos.x, sz - u.pos.z);
        p.sideUntil = now + MOVEMENT.sidestepTicks;
        if (!queued) p.ghostUntil = now + MOVEMENT.ghostTicks;
      } else if (p.fails === MOVEMENT.stuckAvoidAt) {
        p.avoidUntil = now + MOVEMENT.avoidTicks;
      }
    } else p.fails = 0;
    if (!failed || !queued) m.queued = false;
  }

  // ---- aim point
  let ax: number;
  let az: number;
  if (
    dist < MOVEMENT.slotDirectDist &&
    lineClear(free, N, u.pos.x, u.pos.z, sx, sz, u.radius * 0.8)
  ) {
    ax = sx;
    az = sz;
    g.waitSince = -1;
  } else if (!rf) {
    // M1: no field yet — straight for the goal for a short while, then wait.
    if (g.waitSince < 0) g.waitSince = now;
    const waited = now - g.waitSince;
    world.goalFields.noteWait(waited);
    if (waited > MOVEMENT.noFieldStraightTicks) return ZERO;
    ax = sx;
    az = sz;
    if (!lineClear(free, N, u.pos.x, u.pos.z, sx, sz, u.radius * 0.8)) return ZERO;
  } else if (now - g.aimTick === 1 && Math.hypot(g.ax - u.pos.x, g.az - u.pos.z) > 0.9) {
    g.waitSince = -1;
    ax = g.ax;
    az = g.az;
  } else {
    g.waitSince = -1;
    const cx = Math.min(N - 1, Math.max(0, Math.floor(u.pos.x)));
    const cz = Math.min(N - 1, Math.max(0, Math.floor(u.pos.z)));
    let c = cz * N + cx;
    let d = rf.dir[c]!;
    if (d < 0 && c !== rf.goal) {
      // Off the field (pushed onto a blocked edge cell): step to the best neighbour.
      let best = -1;
      let bestD = rf.dist[c]!;
      for (let k = 0; k < 8; k++) {
        const nx = cx + GF_DX[k]!;
        const nz = cz + GF_DZ[k]!;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const nd = rf.dist[nz * N + nx]!;
        if (nd < bestD) {
          bestD = nd;
          best = k;
        }
      }
      if (best < 0) {
        if (rf.done && rf.dist[c] === Infinity) return reresolve(world, u);
        d = -1;
      } else d = best;
    }
    if (d < 0) {
      ax = sx;
      az = sz;
    } else {
      // Farthest field cell within the look-ahead that is in clear line of sight.
      let cx2 = cx;
      let cz2 = cz;
      let kdir = d;
      ax = cx + GF_DX[d]! + 0.5;
      az = cz + GF_DZ[d]! + 0.5;
      for (let k = 0; k < MOVEMENT.lookaheadCells; k++) {
        cx2 += GF_DX[kdir]!;
        cz2 += GF_DZ[kdir]!;
        const tx = cx2 + 0.5;
        const tz = cz2 + 0.5;
        if (lineClear(free, N, u.pos.x, u.pos.z, tx, tz, u.radius * 0.8)) {
          ax = tx;
          az = tz;
        } else break;
        c = cz2 * N + cx2;
        kdir = rf.dir[c]!;
        if (kdir < 0) {
          if (c === rf.goal) {
            ax = sx;
            az = sz;
          }
          break;
        }
      }
    }
    g.ax = ax;
    g.az = az;
    g.aimTick = now;
  }

  let dx = ax - u.pos.x;
  let dz = az - u.pos.z;
  const dl = Math.hypot(dx, dz);
  if (dl < 1e-6) return ZERO;
  dx /= dl;
  dz /= dl;

  // ---- local steering: sidestep / temporary obstacles / head-on lane bias
  if (now < p.avoidUntil) {
    const h = avoidHeading(world, u, dx, dz, free);
    dx = h.x;
    dz = h.z;
  } else if (now < p.sideUntil) {
    const h = rotate(dx, dz, 1.1 * p.side);
    dx = h.x;
    dz = h.z;
  } else if (dist > u.radius * 2) {
    // Detour round units that will not give way: keep walking to the point beyond them.
    if (now >= p.dodgeUntil) {
      const d = detourPoint(world, u, dx, dz, free);
      if (d) {
        p.dodgeX = d.x;
        p.dodgeZ = d.z;
        p.dodgeUntil = now + MOVEMENT.detourKeepTicks;
      } else p.dodgeUntil = 0;
    }
    if (now < p.dodgeUntil) {
      const ex = p.dodgeX - u.pos.x;
      const ez = p.dodgeZ - u.pos.z;
      const el = Math.hypot(ex, ez);
      if (el < 0.5) p.dodgeUntil = 0;
      else {
        dx = ex / el;
        dz = ez / el;
      }
    }
  }
  let cap = speed;
  if (g.speedCap > 0 && u.speed > 0) cap = Math.min(cap, (g.speedCap / u.speed) * speed);
  // Brake before the slot.
  cap = Math.min(cap, Math.sqrt(2 * phys.decel * Math.max(0, dist - MOVEMENT.arriveDist)) + 0.4);
  // Oncoming traffic: steer around it, always towards the same lateral side, so opposing
  // groups form lanes instead of locking head-on (M10). Followers only slow down.
  let sx2 = 0;
  let sz2 = 0;
  const reach = u.radius + MOVEMENT.avoidReach;
  world.grid.query(u.pos.x, u.pos.z, reach + 1, (_i, b) => {
    if (b === u || !b.alive || b.layer !== u.layer) return;
    const rx = b.pos.x - u.pos.x;
    const rz = b.pos.z - u.pos.z;
    const along = rx * dx + rz * dz;
    if (along <= 0) return;
    const dd = Math.hypot(rx, rz);
    if (dd > reach + b.radius) return;
    const bAlong = b.vel.x * dx + b.vel.z * dz;
    if (b.move.mode === 'goal' || b.move.mode === 'path') {
      const bSpeed = Math.hypot(b.vel.x, b.vel.z);
      // A unit walking across my way is not the head of my queue: pass behind it (steer
      // against its sideways motion) and only ease off, never stop and wait for a whole
      // crossing stream (that looked like stop-and-go when groups crossed).
      // Only a unit of another group (another goal) is crossed or gone round: inside a group
      // the units cross each other while they settle into their slots and keep the old rules.
      const otherGroup = !b.move.goal || b.move.goal.cell !== g.cell;
      const crossing =
        otherGroup && bSpeed > 0.3 && Math.abs(bAlong) < MOVEMENT.crossingFactor * bSpeed;
      const gap = dd - u.radius - b.radius;
      if (crossing) {
        const bLat = b.vel.x * -dz + b.vel.z * dx; // > 0: b walks to my left
        const side = bLat > 0 ? -1 : 1;
        const w = 1 - dd / (reach + b.radius);
        sx2 += -dz * side * w * MOVEMENT.crossingSteer;
        sz2 += dx * side * w * MOVEMENT.crossingSteer;
        if (along >= 0.8 * dd && gap < MOVEMENT.followGap) {
          cap = Math.min(cap, Math.max(speed * MOVEMENT.crossingMinSpeed, Math.max(0, gap) * 3));
        }
      } else if (along >= 0.8 * dd && gap < MOVEMENT.followGap) {
        // Facing my way, or a groupmate standing (braking at its slot): follow it. A groupmate
        // moving across my way (a machine turning round) is gone round like any other unit.
        const sameWay = Math.sin(b.rot) * dx + Math.cos(b.rot) * dz > MOVEMENT.followFacingCos;
        if (
          bAlong >= MOVEMENT.followMinSpeed ||
          ((sameWay || (!otherGroup && bSpeed < MOVEMENT.followMinSpeed)) && bAlong > -0.3)
        ) {
          cap = Math.min(cap, Math.max(0, bAlong) + Math.max(0, gap) * 3);
        } else if (bAlong > -0.3) {
          // Standing or turning in my way while on an order of its own: go round it at reduced
          // speed instead of waiting. Waiting here deadlocked two units that each waited for
          // the other (e.g. a ram turning round for a new order in front of a catapult).
          const lat = rx * -dz + rz * dx; // > 0: b is on my left
          const side = lat > 0.05 ? -1 : lat < -0.05 ? 1 : u.id < b.id ? 1 : -1;
          const w = 1 - dd / (reach + b.radius);
          sx2 += -dz * side * w;
          sz2 += dx * side * w;
          cap = Math.min(cap, Math.max(speed * MOVEMENT.crossingMinSpeed, Math.max(0, gap) * 3));
        }
      }
      if (bAlong < -0.3) {
        const lat = rx * -dz + rz * dx; // > 0: b is on my left
        const rs = u.radius + b.radius;
        const w = (1 - dd / (reach + b.radius)) * (rs / (Math.abs(lat) + rs));
        const side = lat > 0.05 ? -1 : lat < -0.05 ? 1 : -1;
        sx2 += -dz * side * w;
        sz2 += dx * side * w;
      }
    }
  });
  if (sx2 !== 0 || sz2 !== 0) {
    dx += sx2 * MOVEMENT.avoidStrength;
    dz += sz2 * MOVEMENT.avoidStrength;
    const l = Math.hypot(dx, dz);
    dx /= l;
    dz /= l;
  }
  return { x: dx * cap, z: dz * cap };
}

/** Diagnosis: what a stuck unit is pressed against (gate > wall cell > crowd > other). */
function stuckCause(world: World, u: UnitEntity, free: Uint8Array): BlockCause {
  const N = world.nav.size;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || !e.gate || e.rubble) continue;
    if (Math.hypot(e.pos.x - u.pos.x, e.pos.z - u.pos.z) < 6) return 'gate';
  }
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++)
      if (!cellFree(free, N, u.pos.x + dx, u.pos.z + dz)) return 'wall';
  let n = 0;
  world.grid.query(u.pos.x, u.pos.z, u.radius + 2.5, (_i, b) => {
    if (b !== u && b.alive && b.layer === u.layer) n++;
  });
  return n > 0 ? 'crowd' : 'other';
}

/** M6/M9: the goal became unreachable for this unit: nearest reachable point, else blocked. */
function reresolve(world: World, u: UnitEntity): V {
  const g = u.move.goal!;
  const nav = world.nav;
  const N = nav.size;
  const comps = world.navq.components(u.side);
  const ux = Math.floor(u.pos.x);
  const uz = Math.floor(u.pos.z);
  const label = comps[uz * N + ux] ?? 0;
  if (label === 0) {
    endGoal(world, u, 'blocked', 'unreachable');
    return ZERO;
  }
  let best = -1;
  let bestD = Infinity;
  for (let c = 0; c < comps.length; c++) {
    if (comps[c] !== label) continue;
    const dx = (c % N) + 0.5 - g.sx;
    const dz = Math.floor(c / N) + 0.5 - g.sz;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (best < 0 || best === g.cell) {
    endGoal(world, u, 'blocked', 'unreachable');
    return ZERO;
  }
  g.cell = best;
  g.sx = (best % N) + 0.5;
  g.sz = Math.floor(best / N) + 0.5;
  u.move.approx = true;
  return ZERO;
}

/**
 * M2/M11: accelerates the unit's velocity towards `desired` and turns its heading at the
 * unit's turn rate. A unit only drives forward along its heading.
 */
export function smoothVelocity(u: UnitEntity, desired: V): V {
  const phys = physOf(u);
  const ds = Math.hypot(desired.x, desired.z);
  const cur = Math.hypot(u.vel.x, u.vel.z);
  let speedT = ds;
  if (ds > 1e-6) {
    const want = yawOf(desired);
    let diff = want - u.rot;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const maxTurn = phys.turnRate * TICK_DT;
    const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
    u.rot += turn;
    const rest = Math.abs(diff - turn);
    speedT = ds * Math.max(0, Math.cos(Math.min(Math.PI / 2, rest)));
  }
  let s = cur;
  if (speedT > s) s = Math.min(speedT, s + phys.accel * TICK_DT);
  else s = Math.max(speedT, s - phys.decel * TICK_DT);
  if (s < 1e-4) return ZERO;
  return { x: Math.sin(u.rot) * s, z: Math.cos(u.rot) * s };
}
