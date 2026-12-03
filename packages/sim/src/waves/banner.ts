import { NAV, WAVES, type RouteId, type Vec2 } from '@siege/shared';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import type { OrderGroup, Wave } from './waves';

/** Calls `visit` for points every `step` m along a polyline, up to `max` m; stops on true. */
function walk(
  pts: readonly Vec2[],
  step: number,
  max: number,
  visit: (p: Vec2) => boolean,
): number {
  let used = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    for (let d = 0; d < l; d += step) {
      if (used + d > max) return -1;
      const f = d / l;
      if (visit({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f })) return 1;
    }
    used += l;
  }
  return used;
}

/**
 * Predicted remaining path of a unit, mirroring its steering: the rest of its route (with its
 * lateral offset; the last waypoint counts as reached `waypointArriveDist` early), then
 * FF_ATT_CORE with the one-node look-ahead the flow steering uses; or its A* path.
 */
export function remainingPath(world: World, u: UnitEntity, max: number): Vec2[] {
  const pts: Vec2[] = [{ x: u.pos.x, z: u.pos.z }];
  const m = u.move;
  const nav = world.nav;
  let len = 0;
  const push = (p: Vec2): void => {
    const q = pts[pts.length - 1]!;
    len += Math.hypot(p.x - q.x, p.z - q.z);
    pts.push(p);
  };
  if (m.mode === 'route' && m.route) {
    const r = world.map.def.routes[m.route];
    for (let i = Math.max(1, m.waypoint); i < r.length && len <= max; i++) {
      const a = r[i - 1]!;
      const b = r[i]!;
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const dx = (b.x - a.x) / l;
      const dz = (b.z - a.z) / l;
      const early = i === r.length - 1 ? NAV.waypointArriveDist : 0;
      push({ x: b.x - dz * m.lateral - dx * early, z: b.z + dx * m.lateral - dz * early });
    }
  } else if (m.mode === 'goal' && m.goal) {
    push({ x: m.goal.sx, z: m.goal.sz });
    return pts;
  } else if (m.mode === 'path' && m.path) {
    for (let i = m.pathIdx; i < m.path.length && len <= max; i++) {
      push({ x: nav.centerX(m.path[i]!), z: nav.centerZ(m.path[i]!) });
    }
    return pts;
  }
  const last = pts[pts.length - 1]!;
  let node = nav.nodeAt(u.layer, last.x, last.z);
  const ff = world.ffAttCore;
  for (let k = 0; k < 4 * max && len <= max; k++) {
    const nx = ff.next[node]!;
    if (nx < 0) break;
    if (k > 0) push({ x: nav.centerX(nx), z: nav.centerZ(nx) });
    node = nx;
  }
  return pts;
}

/**
 * Incoming banner (TECH_PLAN §5.7) for bot waves and human order groups: while the leader is within 5 s of travel (along its path at the
 * wave's slowest base speed) of a DEF-visible cell and not underground, DEF sees a banner;
 * `wave_incoming` fires once when it first appears.
 */
export function updateBanner(
  world: World,
  wave: Wave | OrderGroup,
  units: readonly UnitEntity[],
  ordered: boolean,
): void {
  const leader = units[0];
  // Order groups only count while moving on an ordered path (standing units do not approach).
  if (
    !leader ||
    leader.underground ||
    leader.move.link ||
    (ordered && leader.move.mode !== 'path' && leader.move.mode !== 'goal')
  ) {
    wave.banner = false;
    return;
  }
  let speed = Infinity;
  for (const u of units) if (!u.underground && u.speed < speed) speed = u.speed;
  const max = WAVES.bannerLeadSeconds * speed;
  const pts = remainingPath(world, leader, max);
  const vis = world.vis;
  const seen = walk(pts, WAVES.bannerSampleStep, max, (p) => vis.isVisible('DEF', p.x, p.z));
  const end = pts[pts.length - 1]!;
  wave.banner = seen === 1 || (seen >= 0 && vis.isVisible('DEF', end.x, end.z));
  if (wave.banner && !wave.bannerShown) {
    wave.bannerShown = true;
    world.events.push({ t: 'wave_incoming', waveId: wave.id, route: wave.route });
  }
}

/** Banners DEF currently sees: leader position and route (TECH_PLAN §5.7, for `viewFor`). */
export function bannersFor(
  world: World,
): { waveId: number; route: RouteId; x: number; z: number }[] {
  const out: { waveId: number; route: RouteId; x: number; z: number }[] = [];
  for (const w of [...world.waves.list, ...world.waves.groups]) {
    if (!w.banner || w.done) continue;
    const id = w.unitIds.find((i) => world.entities.get(i)?.alive);
    const leader = id !== undefined ? world.entities.get(id) : undefined;
    if (leader) out.push({ waveId: w.id, route: w.route, x: leader.pos.x, z: leader.pos.z });
  }
  return out;
}
