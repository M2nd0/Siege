import { COMBAT, sampleHeight, type ProjectileType } from '@siege/shared';
import type { HeroEntity, ProjectileEntity, StructureEntity, UnitEntity } from '../world/entities';
import { knockback } from './knockback';
import type { World } from '../world/world';
import { TICK_DT } from '../time';
import { hit, hitArea, type HitSource } from './damage';
import { isStructureTargetable } from '../structures/structures';
import { targetPointFrom, type Target } from './targeting';

const WALL_TYPES: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
]);

/** Time t ≥ 0 at which a projectile of `speed` from S meets a target at P moving with V. */
function interceptTime(
  sx: number,
  sz: number,
  px: number,
  pz: number,
  vx: number,
  vz: number,
  speed: number,
): number {
  const dx = px - sx;
  const dz = pz - sz;
  const a = vx * vx + vz * vz - speed * speed;
  const b = 2 * (dx * vx + dz * vz);
  const c = dx * dx + dz * dz;
  if (Math.abs(a) < 1e-9) return b < 0 ? -c / b : Math.sqrt(c) / speed;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Math.sqrt(c) / speed;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  const t = Math.min(t1, t2) > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
  return t > 0 ? t : Math.sqrt(c) / speed;
}

/** Anything that fires projectiles: a unit or a tower. */
export interface Shooter {
  id: ProjectileEntity['ownerId'];
  side: ProjectileEntity['side'];
  layer: ProjectileEntity['layer'];
  rot: number;
}

/**
 * Spawns a projectile from a unit at a target (TECH_PLAN §5.4). Straight projectiles lead
 * moving targets (first-order intercept) and hit the first enemy they cross; stones are
 * ballistic with a fixed flight time and impact at the aim point.
 */
export function spawnProjectile(
  world: World,
  u: UnitEntity,
  t: Target,
  src: HitSource,
): ProjectileEntity {
  const launch = { x: u.pos.x, y: u.pos.y + COMBAT.projectileLaunchHeight, z: u.pos.z };
  return spawnProjectileFrom(
    world,
    u,
    launch,
    u.attack!.projectile ?? 'arrow',
    u.attack!.aoeRadius,
    t,
    src,
  );
}

/** Spawns a projectile from an explicit launch point (towers fire from their top). */
export function spawnProjectileFrom(
  world: World,
  shooter: Shooter,
  launch: { x: number; y: number; z: number },
  type: ProjectileType,
  aoeRadius: number,
  t: Target,
  src: HitSource,
): ProjectileEntity {
  const sx = launch.x;
  const sz = launch.z;
  const sy = launch.y;
  const p = targetPointFrom(sx, sz, t);
  let ax = p.x;
  let az = p.z;
  let ay =
    t.pos.y + (t.kind !== 'Structure' ? COMBAT.projectileAimHeight : Math.min(t.height / 2, 2));
  const ballistic = type === 'stone';
  let flight: number;
  if (ballistic) {
    flight = COMBAT.stoneFlightTime;
    if (t.kind !== 'Structure') {
      ax += t.vel.x * flight;
      az += t.vel.z * flight;
    }
  } else {
    const speed = COMBAT.projectileSpeed[type];
    if (t.kind !== 'Structure') {
      const ti = interceptTime(sx, sz, ax, az, t.vel.x, t.vel.z, speed);
      ax += t.vel.x * ti;
      az += t.vel.z * ti;
    }
    const d = Math.hypot(ax - sx, az - sz, ay - sy);
    flight = (d + COMBAT.projectileOvershoot) / speed;
    if (t.kind === 'Structure') ay = Math.min(ay, sy);
  }
  const dist = Math.hypot(ax - sx, az - sz, ay - sy);
  const speed = ballistic ? dist / flight : COMBAT.projectileSpeed[type];
  const inv = dist > 1e-9 ? 1 / dist : 0;
  const e: ProjectileEntity = {
    id: world.ids.next(),
    kind: 'Projectile',
    type,
    side: shooter.side,
    pos: { x: sx, y: sy, z: sz },
    rot: shooter.rot,
    hp: 1,
    maxHp: 1,
    layer: shooter.layer,
    flags: 0,
    alive: true,
    ownerId: shooter.id,
    targetId: t.id,
    vel: { x: (ax - sx) * inv * speed, y: (ay - sy) * inv * speed, z: (az - sz) * inv * speed },
    src: { ...src, ranged: true },
    aoeRadius,
    ballistic,
    knockback: ballistic && aoeRadius > 0 ? COMBAT.explosionKnockback.stone : undefined,
    aim: { x: ax, y: ay, z: az },
    endTick: world.tick + Math.max(1, Math.ceil(flight / TICK_DT)),
  };
  world.entities.set(e.id, e);
  return e;
}

function srcOf(p: ProjectileEntity, x: number, z: number): HitSource {
  return { ...p.src, x, z };
}

function impact(
  world: World,
  p: ProjectileEntity,
  x: number,
  z: number,
  direct: Target | null,
): void {
  p.alive = false;
  const src = srcOf(p, p.pos.x, p.pos.z);
  if (p.aoeRadius > 0) {
    const victims = hitArea(world, x, z, p.aoeRadius, src, 'aoe');
    if (p.heroId) for (const v of victims) heroHitEvent(world, p.heroId, v, x, z);
    if (p.knockback) explosionKnockback(world, victims, x, z, p.knockback);
  } else if (direct) {
    const dealt = hit(world, direct, src, 'projectile');
    if (p.heroId && dealt > 0) heroHitEvent(world, p.heroId, direct, x, z, dealt);
  }
}

/** Pushes the survivors of an explosion radially away from its centre (TECH_PLAN §5.4). */
export function explosionKnockback(
  world: World,
  victims: readonly (UnitEntity | HeroEntity)[],
  x: number,
  z: number,
  meters: number,
): void {
  for (const v of victims) {
    if (!v.alive) continue;
    let dx = v.pos.x - x;
    let dz = v.pos.z - z;
    if (Math.hypot(dx, dz) < 1e-6) {
      dx = Math.sin(v.rot);
      dz = Math.cos(v.rot);
    }
    knockback(world, v, dx, dz, meters);
  }
}

/** A hero's attack hit something (client hit markers, TECH_PLAN §8.3). */
export function heroHitEvent(
  world: World,
  heroId: ProjectileEntity['ownerId'],
  target: Target,
  x: number,
  z: number,
  amount = 0,
): void {
  world.events.push({ t: 'hero_hit', heroId, targetId: target.id, amount, x, z });
}

/** Advances projectiles; straight ones hit the first enemy unit or structure they cross. */
export function updateProjectiles(world: World): void {
  const now = world.tick;
  const nav = world.nav;
  for (const p of world.entities.values()) {
    if (p.kind !== 'Projectile' || !p.alive) continue;
    const x0 = p.pos.x;
    const y0 = p.pos.y;
    const z0 = p.pos.z;
    const x1 = x0 + p.vel.x * TICK_DT;
    const y1 = y0 + p.vel.y * TICK_DT;
    const z1 = z0 + p.vel.z * TICK_DT;
    if (p.gravity) p.vel.y -= p.gravity * TICK_DT;
    if (p.ballistic) {
      p.pos.x = x1;
      p.pos.y = y1;
      p.pos.z = z1;
      if (now + 1 >= p.endTick) impact(world, p, p.aim.x, p.aim.z, null);
      continue;
    }
    const sx = x1 - x0;
    const sz = z1 - z0;
    const segLen2 = sx * sx + sz * sz;
    let bestT = Infinity;
    let bestTarget: Target | null = null;
    world.grid.query((x0 + x1) / 2, (z0 + z1) / 2, Math.sqrt(segLen2) / 2 + 3, (_i, u) => {
      if (!u.alive || u.side === p.side || u.move.link || u.underground) return;
      const t =
        segLen2 > 0
          ? Math.max(0, Math.min(1, ((u.pos.x - x0) * sx + (u.pos.z - z0) * sz) / segLen2))
          : 0;
      const cx = x0 + sx * t - u.pos.x;
      const cz = z0 + sz * t - u.pos.z;
      if (cx * cx + cz * cz > u.radius * u.radius) return;
      const y = y0 + (y1 - y0) * t;
      if (Math.abs(y - (u.pos.y + COMBAT.bodyCenterHeight)) > COMBAT.projectileHitHalfHeight)
        return;
      if (t < bestT) {
        bestT = t;
        bestTarget = u;
      }
    });
    for (const h of world.heroList) {
      if (!h.alive || h.side === p.side || h.body.climb) continue;
      const t =
        segLen2 > 0
          ? Math.max(0, Math.min(1, ((h.pos.x - x0) * sx + (h.pos.z - z0) * sz) / segLen2))
          : 0;
      const cx = x0 + sx * t - h.pos.x;
      const cz = z0 + sz * t - h.pos.z;
      if (cx * cx + cz * cz > h.radius * h.radius) continue;
      const y = y0 + (y1 - y0) * t;
      if (Math.abs(y - (h.pos.y + COMBAT.bodyCenterHeight)) > COMBAT.projectileHitHalfHeight)
        continue;
      if (t < bestT) {
        bestT = t;
        bestTarget = h;
      }
    }
    // Enemy structures along the segment (sampled every 0.25 m), if the projectile is lower
    // than the structure top.
    const steps = Math.max(1, Math.ceil(Math.sqrt(segLen2) / 0.25));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (t >= bestT) break;
      const node = nav.nodeAt(0, x0 + sx * t, z0 + sz * t);
      const s = structureAtAnyLayer(world, node);
      if (!s) continue;
      if (s.side === p.side) {
        // The hero's shots are stopped by its own walls too (units and towers shoot over them).
        if (!p.heroId || !s.alive || s.rubble || s.open || !WALL_TYPES.has(s.type)) continue;
        if (y0 + (y1 - y0) * t > s.pos.y + s.height) continue;
        p.pos.x = x0 + sx * t;
        p.pos.z = z0 + sz * t;
        p.alive = false;
        bestTarget = null;
        bestT = -1;
        break;
      }
      if (!isStructureTargetable(s)) continue;
      const y = y0 + (y1 - y0) * t;
      if (y > s.pos.y + s.height) continue;
      bestT = t;
      bestTarget = s;
      break;
    }
    if (bestT < 0) continue; // absorbed by a friendly wall
    if (bestTarget) {
      const tgt = bestTarget as Target;
      p.pos.x = x0 + sx * bestT;
      p.pos.z = z0 + sz * bestT;
      impact(world, p, p.pos.x, p.pos.z, tgt);
      continue;
    }
    p.pos.x = x1;
    p.pos.y = y1;
    p.pos.z = z1;
    if (p.groundHit && y1 <= sampleHeight(world.map, x1, z1)) {
      p.pos.y = sampleHeight(world.map, x1, z1);
      impact(world, p, x1, z1, null);
      continue;
    }
    if (now + 1 >= p.endTick || y1 < -5) impact(world, p, x1, z1, null);
  }
}

function structureAtAnyLayer(world: World, groundNode: number): StructureEntity | null {
  const nav = world.nav;
  return nav.structureAt(groundNode + nav.n) ?? nav.structureAt(groundNode);
}
