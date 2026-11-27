import { COMBAT } from '@siege/shared';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';

/**
 * Moves a unit `meters` along (dirX, dirZ) over `knockbackDuration`, ignoring steering
 * (TECH_PLAN §5.4). Siege machines and the troll are immune. Emits `knockback`.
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
