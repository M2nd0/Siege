import { updateAttacks } from '../combat/attack';
import { updateProjectiles } from '../combat/projectiles';
import { updateStatuses } from '../combat/statusSystem';
import { updateTargeting } from '../combat/targeting';
import { updateMovement } from '../units/movement';
import { cleanupDead, collectUnits, updateNav, type World } from './world';

/**
 * Advances the world by one fixed 50 ms tick (TECH_PLAN §4, §5.1). Order: statuses → nav
 * recompute → spatial hash → targeting → attacks → movement → projectiles → cleanup.
 */
export function stepWorld(world: World): void {
  updateStatuses(world);
  updateNav(world);
  world.units = collectUnits(world);
  world.grid.rebuild(world.units);
  updateTargeting(world);
  updateAttacks(world);
  updateMovement(world);
  world.grid.rebuild(world.units);
  updateProjectiles(world);
  cleanupDead(world);
  world.tick++;
}
