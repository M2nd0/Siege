import { applyDamage } from '../combat/damage';
import type { World } from '../world/world';

/**
 * Water kills (user request 2026-12-11): any unit standing on the ground layer on a moat cell
 * dies at once. The bridge deck is not moat, so crossing there is safe. Not on a link
 * (stairs, ladders, ramps) and not underground.
 */
export function updateDrowning(world: World): void {
  if (!world.drowning) return;
  const nav = world.nav;
  for (const u of world.units) {
    if (!u.alive || u.move.link || u.underground || u.layer !== 0) continue;
    if (!nav.isMoat(nav.nodeAt(0, u.pos.x, u.pos.z))) continue;
    applyDamage(
      world,
      u,
      u.hp,
      { id: 0, side: u.side === 'ATT' ? 'DEF' : 'ATT', x: u.pos.x, z: u.pos.z },
      'drown',
    );
  }
}
