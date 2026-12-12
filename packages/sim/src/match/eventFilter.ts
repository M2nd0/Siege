import type { EntityId, PlayerIdx, Side } from '@siege/shared';
import type { SimEvent } from '../world/events';

/**
 * Authoritative event filter (TECH_PLAN §8.3, §5.10): which events one player may receive.
 * Events about an entity need that entity in the player's view this tick or the previous one
 * (so deaths of just-removed entities still arrive); side-specific events only reach their side.
 */
export function filterEventsFor(
  events: readonly SimEvent[],
  player: PlayerIdx,
  side: Side,
  visibleNow: ReadonlySet<EntityId>,
  visiblePrev: ReadonlySet<EntityId>,
): SimEvent[] {
  const seen = (id: EntityId): boolean => visibleNow.has(id) || visiblePrev.has(id);
  return events.filter((e) => {
    switch (e.t) {
      case 'bounty':
      case 'queue_spawn':
        return e.side === side;
      case 'building_done':
        return e.side === side || seen(e.id);
      case 'camp_alarm':
        return side === 'ATT';
      case 'order_result':
      case 'order_issued':
        return e.side === side;
      case 'hero_mode':
        return e.player === player;
      case 'wave_repelled':
        return true;
      case 'wave_sent':
      case 'wave_dissolved':
        return side === 'ATT';
      case 'wave_incoming':
        return side === 'DEF';
      case 'hero_ability':
      case 'hero_hit':
        return seen(e.heroId);
      case 'hero_spawn':
        return e.player === player || seen(e.id);
      case 'tunnel_open':
        return true;
      default:
        return !('id' in e) || seen(e.id as EntityId);
    }
  });
}
