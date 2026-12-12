import type { EntityId } from '@siege/shared';
import type { World } from '../world/world';
import { TICK_DT } from '../time';
import { applyDamage } from './damage';
import { pruneStatuses, strongestStatus } from './status';

/** Expires status effects and applies burn damage over time (TECH_PLAN §5.4). */
export function updateStatuses(world: World): void {
  const now = world.tick;
  for (const e of world.entities.values()) {
    if (e.kind === 'Projectile' || e.kind === 'AreaEffect' || !e.alive) continue;
    pruneStatuses(e.statuses, now);
    const burn = strongestStatus(e.statuses, 'burn', now);
    if (burn) {
      const src = world.entities.get(burn.sourceId as EntityId);
      applyDamage(
        world,
        e,
        burn.a * TICK_DT,
        { id: src ? src.id : 0, side: src ? src.side : null, x: e.pos.x, z: e.pos.z },
        'burn',
      );
    }
  }
}
