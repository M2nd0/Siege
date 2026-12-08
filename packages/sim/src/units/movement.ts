import { COMBAT, NAV, sampleHeight, yawOf } from '@siege/shared';
import type { NavLink } from '../nav/grid';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { hasStatus, statusA } from '../combat/status';
import {
  attackRange,
  inAttackRange,
  isValidTarget,
  reach,
  roamsWhileMoving,
  targetPoint,
} from '../combat/targeting';
import { meleeApproach } from '../combat/meleeSlots';
import { TICK_DT } from '../time';
import { resolveStatic, separate } from './collision';
import { smoothVelocity, steerGoal } from './goalMove';

interface V {
  x: number;
  z: number;
}

const ZERO: V = { x: 0, z: 0 };

function steerTo(u: UnitEntity, px: number, pz: number, speed: number): V {
  const dx = px - u.pos.x;
  const dz = pz - u.pos.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return ZERO;
  const s = Math.min(speed, len / TICK_DT);
  return { x: (dx / len) * s, z: (dz / len) * s };
}

function unitSpeed(world: World, u: UnitEntity): number {
  const nav = world.nav;
  const node = nav.nodeAt(u.layer, u.pos.x, u.pos.z);
  const now = world.tick;
  return (
    u.speed *
    nav.speedMult(node) *
    (1 - statusA(u.statuses, 'slow', now)) *
    (1 + statusA(u.statuses, 'buff', now))
  );
}

/** Walks to the start of a link and enters it when its capacity allows (TECH_PLAN §5.3). */
function approachLink(world: World, u: UnitEntity, link: NavLink, speed: number): V {
  const nav = world.nav;
  const fx = nav.centerX(link.from);
  const fz = nav.centerZ(link.from);
  if (Math.hypot(fx - u.pos.x, fz - u.pos.z) > NAV.pathNodeArriveDist)
    return steerTo(u, fx, fz, speed);
  const now = world.tick;
  if (link.capacityPerSec > 0 && now < link.nextFreeTick) return ZERO;
  if (link.capacityPerSec > 0) {
    link.nextFreeTick = now + Math.max(1, Math.round(1 / link.capacityPerSec / TICK_DT));
  }
  const toLayer = nav.layerOf(link.to);
  const tx = nav.centerX(link.to);
  const tz = nav.centerZ(link.to);
  const ty = toLayer === 1 ? nav.wallWalkHeight : sampleHeight(world.map, tx, tz);
  const ticks = Math.max(1, Math.ceil(link.length / Math.max(0.1, u.speed) / TICK_DT));
  u.move.link = {
    linkId: link.id,
    startTick: now,
    endTick: now + ticks,
    from: { x: u.pos.x, y: u.pos.y, z: u.pos.z },
    to: { x: tx, y: ty, z: tz },
    toLayer,
  };
  return ZERO;
}

function advanceLink(world: World, u: UnitEntity): void {
  const l = u.move.link!;
  const f = Math.min(1, (world.tick + 1 - l.startTick) / (l.endTick - l.startTick));
  u.pos.x = l.from.x + (l.to.x - l.from.x) * f;
  u.pos.y = l.from.y + (l.to.y - l.from.y) * f;
  u.pos.z = l.from.z + (l.to.z - l.from.z) * f;
  if (f >= 1) {
    u.layer = l.toLayer;
    u.move.link = null;
  }
}

function steerFlow(world: World, u: UnitEntity, speed: number): V {
  if (u.side !== 'ATT') return ZERO;
  const nav = world.nav;
  const ff = world.ffAttCore;
  const node = nav.nodeAt(u.layer, u.pos.x, u.pos.z);
  const nxt = ff.next[node]!;
  if (nxt < 0) return ZERO;
  const linkId = ff.nextLink[node]!;
  if (linkId >= 0) {
    const link = nav.links[linkId];
    if (link) return approachLink(world, u, link, speed);
  }
  const blocker = nav.blockerFor(nxt, u.side);
  if (blocker) {
    u.move.obstructionId = blocker.id;
    if (isValidTarget(world, u, blocker) && inAttackRange(u, blocker)) return ZERO;
    return steerTo(u, nav.centerX(nxt), nav.centerZ(nxt), speed);
  }
  // Large units (ram, troll, catapult) touch a blocker while the next cells are still open:
  // look ahead about their radius along the field for the structure in the way.
  let ahead = nxt;
  for (let k = 0; k < Math.ceil(u.radius); k++) {
    if (ff.nextLink[ahead]! >= 0) break;
    ahead = ff.next[ahead]!;
    if (ahead < 0) break;
    const b = nav.blockerFor(ahead, u.side);
    if (b) {
      u.move.obstructionId = b.id;
      if (isValidTarget(world, u, b) && inAttackRange(u, b)) return ZERO;
      break;
    }
  }
  const n2 = ff.next[nxt]!;
  if (n2 >= 0 && ff.nextLink[nxt]! < 0 && nav.isOpen(n2, u.side)) {
    return steerTo(u, nav.centerX(n2), nav.centerZ(n2), speed);
  }
  return steerTo(u, nav.centerX(nxt), nav.centerZ(nxt), speed);
}

function steerPath(world: World, u: UnitEntity, speed: number): V {
  const nav = world.nav;
  const m = u.move;
  const path = m.path;
  if (!path) {
    m.mode = 'idle';
    return ZERO;
  }
  const cur = nav.nodeAt(u.layer, u.pos.x, u.pos.z);
  // Skip nodes already reached (including one skipped by corner smoothing).
  for (let k = Math.min(path.length - 1, m.pathIdx + 2); k >= m.pathIdx; k--) {
    if (path[k] === cur) {
      m.pathIdx = k + 1;
      break;
    }
  }
  // Large units cannot enter cells hugging a wall: a node also counts as reached within the
  // unit's radius of its centre (same layer).
  while (m.pathIdx < path.length) {
    const n = path[m.pathIdx]!;
    if (nav.layerOf(n) !== u.layer) break;
    const d = Math.hypot(nav.centerX(n) - u.pos.x, nav.centerZ(n) - u.pos.z);
    if (d > Math.max(0.5, u.radius)) break;
    m.pathIdx++;
  }
  if (m.pathIdx >= path.length) {
    m.mode = 'idle';
    m.path = null;
    return ZERO;
  }
  const p = path[m.pathIdx]!;
  if (nav.layerOf(p) !== u.layer) {
    const prev = m.pathIdx > 0 ? path[m.pathIdx - 1]! : cur;
    const link = nav.findLink(prev, p, u.side);
    if (link) return approachLink(world, u, link, speed);
    m.pathIdx++;
    return ZERO;
  }
  const blocker = nav.blockerFor(p, u.side);
  if (blocker) {
    m.obstructionId = blocker.id;
    if (isValidTarget(world, u, blocker) && inAttackRange(u, blocker)) return ZERO;
    return steerTo(u, nav.centerX(p), nav.centerZ(p), speed);
  }
  const q = path[m.pathIdx + 1];
  if (q !== undefined && nav.layerOf(q) === u.layer && nav.isOpen(q, u.side)) {
    return steerTo(u, nav.centerX(q), nav.centerZ(q), speed);
  }
  return steerTo(u, nav.centerX(p), nav.centerZ(p), speed);
}

function steerRoute(world: World, u: UnitEntity, speed: number): V {
  const m = u.move;
  const pts = m.route ? world.map.def.routes[m.route] : undefined;
  if (!pts) {
    m.mode = 'idle';
    return ZERO;
  }
  while (m.waypoint < pts.length) {
    const i = m.waypoint;
    const a = pts[i === 0 ? 0 : i - 1]!;
    const b = pts[i === 0 ? 1 : i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const dx = (b.x - a.x) / len;
    const dz = (b.z - a.z) / len;
    const wp = pts[i]!;
    const tx = wp.x - dz * m.lateral;
    const tz = wp.z + dx * m.lateral;
    const passed = (u.pos.x - tx) * dx + (u.pos.z - tz) * dz >= 0;
    if (passed || Math.hypot(tx - u.pos.x, tz - u.pos.z) < NAV.waypointArriveDist) {
      m.waypoint++;
      continue;
    }
    return steerTo(u, tx, tz, speed);
  }
  // Route end: wave units wait for the wave controller (TECH_PLAN §5.7) to pick the next
  // leg; units without a wave continue on FF_ATT_CORE.
  if (u.waveId) {
    m.mode = 'arrived';
    return ZERO;
  }
  m.mode = 'flow';
  return steerFlow(world, u, speed);
}

function desiredVelocity(world: World, u: UnitEntity): V {
  const m = u.move;
  const speed = unitSpeed(world, u);
  const tid = u.combat.targetId;
  const tgt = tid ? world.entities.get(tid) : undefined;
  const c = u.combat;
  const roam = roamsWhileMoving(u);
  // C6: no walking during a wind-up or the backswing after a release.
  if (!roam && (c.windupEndTick >= 0 || world.tick < c.recoverUntil)) return ZERO;
  if (isValidTarget(world, u, tgt) && !roam) {
    // A structure far away is reached along the path, not by direct steering.
    const walking = m.mode === 'path' || m.mode === 'goal';
    const chase =
      m.mode !== 'hold' &&
      m.mode !== 'arrived' &&
      (!walking || m.engage || c.forced) &&
      !(walking && tgt.kind === 'Structure') &&
      tid !== m.obstructionId;
    if (inAttackRange(u, tgt)) {
      // C5: a ranged unit that is closing in walks on to range x 0.9 (no stop at the edge).
      const closeIn =
        chase &&
        u.attack!.kind === 'ranged' &&
        tgt.kind !== 'Structure' &&
        Math.hypot(u.vel.x, u.vel.z) > 0.1 &&
        reach(u, tgt) > attackRange(u) * COMBAT.rangedStopFactor;
      // C4: a melee unit in range keeps stepping onto its own slot (between attacks), so it
      // does not stand on the slots of the attackers behind it.
      const toSlot =
        chase &&
        tgt.kind !== 'Structure' &&
        c.slotTargetId === tgt.id &&
        c.slotRing >= 0 &&
        u.attack!.kind === 'melee';
      if (toSlot) {
        const p = meleeApproach(world, u, tgt);
        if (Math.hypot(p.x - u.pos.x, p.z - u.pos.z) > 0.4) return steerTo(u, p.x, p.z, speed);
        return ZERO;
      }
      if (!closeIn) return ZERO;
    }
    const minR = u.attack!.minRange;
    if (minR > 0 && (chase || c.forced) && reach(u, tgt) < minR) {
      // Too close for a siege engine: back off straight away from the target to beyond the
      // minimum range, instead of standing there unable to shoot.
      let ax = u.pos.x - tgt.pos.x;
      let az = u.pos.z - tgt.pos.z;
      const al = Math.hypot(ax, az) || 1;
      ax /= al;
      az /= al;
      const back = minR + COMBAT.minRangeBackoff - reach(u, tgt);
      return steerTo(u, u.pos.x + ax * back, u.pos.z + az * back, speed);
    }
    if (chase) {
      if (u.attack!.kind === 'melee' && tgt.kind !== 'Structure') {
        // C4: walk to the claimed slot (or wait near the target without one).
        const p = meleeApproach(world, u, tgt);
        if (p.wait && Math.hypot(p.x - u.pos.x, p.z - u.pos.z) < 0.5) return ZERO;
        return steerTo(u, p.x, p.z, speed);
      }
      const p = targetPoint(u, tgt);
      return steerTo(u, p.x, p.z, speed);
    }
  }
  if (c.returning && m.mode === 'idle' && !tid) {
    // C3: back to where the unit started engaging.
    if (Math.hypot(c.anchorX - u.pos.x, c.anchorZ - u.pos.z) < 0.5) {
      c.returning = false;
      c.anchorSet = false;
    } else return steerTo(u, c.anchorX, c.anchorZ, speed);
  }
  m.obstructionId = 0;
  switch (m.mode) {
    case 'route':
      return steerRoute(world, u, speed);
    case 'flow':
      return steerFlow(world, u, speed);
    case 'path':
      return steerPath(world, u, speed);
    case 'goal':
      return steerGoal(world, u, speed);
    default:
      return ZERO;
  }
}

/**
 * Unit movement (TECH_PLAN §5.3, §5.7): steering along routes, FF_ATT_CORE or A* paths,
 * link traversal, terrain speed multipliers, knockback, then position relaxation (separation
 * + static collision).
 */
export function updateMovement(world: World): void {
  const now = world.tick;
  const units = world.units;
  world.goalFields.step(now);
  for (const u of units) {
    if (!u.alive) continue;
    if (u.move.link) {
      advanceLink(world, u);
      u.vel = { x: 0, z: 0 };
      continue;
    }
    let v: V;
    let stunned = false;
    if (u.knock && now < u.knock.untilTick) {
      v = { x: u.knock.vx, z: u.knock.vz };
    } else {
      u.knock = null;
      if (hasStatus(u.statuses, 'stun', now)) {
        v = ZERO;
        stunned = true;
      } else v = desiredVelocity(world, u);
    }
    if (u.move.mode === 'goal' && !stunned && !(u.knock && now < u.knock.untilTick)) {
      v = smoothVelocity(u, v);
    }
    u.vel = { x: v.x, z: v.z };
    u.pos.x += v.x * TICK_DT;
    u.pos.z += v.z * TICK_DT;
    if ((v.x !== 0 || v.z !== 0) && u.move.mode !== 'goal') u.rot = yawOf(v);
  }
  for (let it = 0; it < NAV.separationIterations; it++) {
    const applied = separate(world);
    for (const u of units) if (u.alive && !u.move.link) resolveStatic(world, u);
    if (applied === 0) break;
  }
  const nav = world.nav;
  for (const u of units) {
    if (!u.alive || u.move.link) continue;
    if (u.layer === 1 && nav.walkable[nav.nodeAt(1, u.pos.x, u.pos.z)] !== 1) u.layer = 0;
    u.pos.y = u.layer === 1 ? nav.wallWalkHeight : sampleHeight(world.map, u.pos.x, u.pos.z);
  }
}
