import { COMBAT } from '@siege/shared';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';

/**
 * Moves a unit `meters` along (dirX, dirZ) over `knockbackDuration`, ignoring steering
 * (TECH_PLAN §5.4). Siege machines are immune. Emits `knockback`.
 */
export function applyImpulse(
  world: World,
  u: UnitEntity,
  dirX: number,
  dirZ: number,
  meters: number,
): boolean {
  if (!u.alive || u.knockbackImmune || meters <= 0) return false;
  const len = Math.hypot(dirX, dirZ);
  if (len < 1e-9) return false;
  const nx = dirX / len;
  const nz = dirZ / len;
  const ticks = Math.max(1, secondsToTicks(COMBAT.knockbackDuration));
  const speed = meters / (ticks * TICK_DT);
  u.knock = { vx: nx * speed, vz: nz * speed, untilTick: world.tick + ticks };
  u.combat.windupEndTick = -1;
  world.events.push({ t: 'knockback', id: u.id, dirX: nx, dirZ: nz, meters });
  return true;
}

/**
 * Knocks a unit or hero `meters` away along (dirX, dirZ) over `knockbackDuration`. Units go
 * through `applyImpulse` (siege machines are immune); heroes get a timed displacement that the
 * hero update applies with collision (TECH_PLAN §5.4).
 */
export function knockback(
  world: World,
  e: UnitEntity | HeroEntity,
  dirX: number,
  dirZ: number,
  meters: number,
): boolean {
  if (e.kind === 'Unit') return applyImpulse(world, e, dirX, dirZ, meters);
  if (!e.alive || meters <= 0 || e.body.climb) return false;
  const len = Math.hypot(dirX, dirZ);
  if (len < 1e-9) return false;
  const nx = dirX / len;
  const nz = dirZ / len;
  const ticks = Math.max(1, secondsToTicks(COMBAT.knockbackDuration));
  const speed = meters / (ticks * TICK_DT);
  e.hc.knock = { vx: nx * speed, vz: nz * speed, untilTick: world.tick + ticks };
  e.hc.chargeSince = -1;
  world.events.push({ t: 'knockback', id: e.id, dirX: nx, dirZ: nz, meters });
  return true;
}
