import { updateAreaEffects } from '../abilities/areaEffects';
import { updateAttacks } from '../combat/attack';
import { updateProjectiles } from '../combat/projectiles';
import { updateStatuses } from '../combat/statusSystem';
import { updateTargeting } from '../combat/targeting';
import { updateMeleeSlots } from '../combat/meleeSlots';
import { updateEconomy } from '../economy/economy';
import { processQueues } from '../economy/queue';
import { updateConstruction } from '../structures/build';
import { updateVisibility } from '../fog/visibility';
import { updatePontoons } from '../structures/pontoon';
import { updateRepairs } from '../structures/repair';
import { updateWorkers } from '../units/workers';
import { updateTowers } from '../structures/towers';
import { updateCampWatch } from '../structures/camp';
import { updateTraps } from '../structures/traps';
import { updateHeroes } from '../hero/update';
import { updateTunnel } from '../tunnel/tunnel';
import { updateMovement } from '../units/movement';
import { updateDrowning } from '../units/drowning';
import { updateOrders } from '../units/orderQueue';
import { updateUnitSpecials } from '../units/specials';
import { updateWaves } from '../waves/waves';
import { cleanupDead, collectUnits, updateNav, type World } from './world';

/**
 * Advances the world by one fixed 50 ms tick (TECH_PLAN §4, §5.1). Order: statuses →
 * construction → income → purchase queue →
 * nav recompute → spatial hash → visibility → waves → unit specials → targeting → melee slots → towers →
 * camp watch →
 * attacks → movement → heroes → tunnel → projectiles → traps → area effects → repairs →
 * cleanup.
 */
export function stepWorld(world: World): void {
  updateStatuses(world);
  updateConstruction(world);
  updateEconomy(world);
  processQueues(world);
  updateNav(world);
  world.units = collectUnits(world);
  world.grid.rebuild(world.units);
  updateVisibility(world);
  updateWaves(world);
  updatePontoons(world);
  updateUnitSpecials(world);
  updateOrders(world);
  updateTargeting(world);
  updateMeleeSlots(world);
  updateTowers(world);
  updateCampWatch(world);
  updateAttacks(world);
  updateMovement(world);
  updateHeroes(world);
  updateDrowning(world);
  updateTunnel(world);
  world.units = collectUnits(world);
  world.grid.rebuild(world.units);
  updateProjectiles(world);
  updateTraps(world);
  updateAreaEffects(world);
  updateWorkers(world);
  updateRepairs(world);
  cleanupDead(world);
  world.tick++;
}
