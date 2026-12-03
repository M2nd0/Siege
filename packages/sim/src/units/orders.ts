import {
  clamp,
  distPointSegment,
  NAV,
  type EntityId,
  type Layer,
  type RouteId,
} from '@siege/shared';
import { findPath } from '../nav/astar';
import { canEverAttack } from '../combat/targeting';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';

function resetMove(u: UnitEntity): void {
  u.move.goal = null;
  u.move.approx = false;
  u.move.path = null;
  u.move.pathIdx = 0;
  u.move.route = null;
  u.move.engage = false;
  u.move.obstructionId = 0;
}

/** Follows a route polyline, then FF_ATT_CORE (TECH_PLAN §5.7). */
export function sendAlongRoute(world: World, u: UnitEntity, route: RouteId): void {
  const pts = world.map.def.routes[route];
  const p0 = pts[0]!;
  const p1 = pts[1]!;
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
  const px = -(p1.z - p0.z) / len;
  const pz = (p1.x - p0.x) / len;
  resetMove(u);
  u.move.mode = 'route';
  u.move.route = route;
  u.move.waypoint = 0;
  u.move.lateral = clamp(
    (u.pos.x - p0.x) * px + (u.pos.z - p0.z) * pz,
    -NAV.routeLateralOffsetMax,
    NAV.routeLateralOffsetMax,
  );
}

/** Follows FF_ATT_CORE directly. */
export function followCoreFlow(u: UnitEntity): void {
  resetMove(u);
  u.move.mode = 'flow';
}

/** Move / attack-move to a point via A* (TECH_PLAN §5.3, §5.9 `order`). */
export function orderMove(
  world: World,
  u: UnitEntity,
  x: number,
  z: number,
  layer: Layer = 0,
  engage = false,
): boolean {
  const nav = world.nav;
  const start = nav.nodeAt(u.layer, u.pos.x, u.pos.z);
  const goal = nav.nodeAt(layer, x, z);
  const path = findPath(nav, start, goal, u.side);
  if (!path) return false;
  resetMove(u);
  u.move.mode = 'path';
  u.move.path = path;
  u.move.pathIdx = 0;
  u.move.engage = engage;
  if (!u.combat.forced) u.combat.targetId = 0;
  return true;
}

/** Attack-target order: the unit keeps this target until it dies (TECH_PLAN §5.4). */
export function orderAttackTarget(world: World, u: UnitEntity, targetId: EntityId): boolean {
  const t = world.entities.get(targetId);
  if (!t || t.side === u.side || !u.attack || !canEverAttack(u, t)) return false;
  u.combat.targetId = targetId;
  u.combat.forced = true;
  if (u.move.mode === 'hold') u.move.mode = 'idle';
  return true;
}

export function orderHold(u: UnitEntity): void {
  resetMove(u);
  u.move.mode = 'hold';
  u.combat.forced = false;
}

export function orderStop(u: UnitEntity): void {
  resetMove(u);
  u.move.mode = 'idle';
  u.combat.forced = false;
  u.combat.targetId = 0;
}

/**
 * Follows a route from the unit's current position: starts at the end of the route segment
 * nearest to the unit (redirects, TECH_PLAN §5.7).
 */
export function sendAlongRouteFromHere(world: World, u: UnitEntity, route: RouteId): void {
  const pts = world.map.def.routes[route];
  let best = 1;
  let bestD = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const d = distPointSegment({ x: u.pos.x, z: u.pos.z }, pts[i - 1]!, pts[i]!);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  sendAlongRoute(world, u, route);
  const a = pts[best - 1]!;
  const b = pts[best]!;
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  u.move.waypoint = best;
  u.move.lateral = clamp(
    (u.pos.x - a.x) * (-(b.z - a.z) / len) + (u.pos.z - a.z) * ((b.x - a.x) / len),
    -NAV.routeLateralOffsetMax,
    NAV.routeLateralOffsetMax,
  );
}
