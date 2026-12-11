import {
  BUILDINGS,
  ECONOMY,
  STRUCTURE_BOUNTY_CLASS,
  isBuildingType as isBuilding,
  type Side,
} from '@siege/shared';
import { clearQueueOf } from '../economy/queue';
import { campAlarm } from '../structures/camp';
import type { HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { earn } from '../economy/economy';
import { secondsToTicks } from '../time';
import { onHeroKilled } from '../hero/state';

/**
 * Side effects of damage and deaths that belong to other systems (economy, repair, links).
 * Kept here so `damage.ts` stays a pure combat module.
 */

/** Pays the kill bounty to the killer's side (TECH_PLAN §5.8). */
export function onUnitKilled(world: World, u: UnitEntity | HeroEntity, killer: Side | null): void {
  if (killer && killer !== u.side) {
    if (u.kind === 'Hero') earn(world, killer, ECONOMY.heroKillBounty[killer], 'hero');
    else {
      const mult = u.type === 'troll' ? ECONOMY.trollBountyMult : 1;
      earn(world, killer, ECONOMY.unitKillBounty[killer] * mult, 'unit');
      if (u.side === 'ATT') {
        // DEF kill bounty: every N attacker units killed (humans and bots alike).
        const b = ECONOMY.defKillBounty;
        if (++world.waves.attKilled % b.every === 0) earn(world, 'DEF', b.gold, 'kills');
      }
    }
  }
  if (u.kind === 'Hero') onHeroKilled(world, u);
}

/** An enemy hit pauses a running repair (TECH_PLAN §5.5). */
export function onStructureDamaged(
  world: World,
  s: StructureEntity,
  by: Side | null,
  _amount: number,
): void {
  if (by !== s.side) s.lastHitTick = world.tick;
  if (by === 'DEF' && s.side === 'ATT' && isBuilding(s.type)) campAlarm(world, s);
  if (s.repair && by !== null && by !== s.side) {
    s.repair.pausedUntil = world.tick + secondsToTicks(ECONOMY.repairPauseOnHit);
  }
}

/** Bounties and dependent cleanup when a structure is destroyed. */
export function onStructureDestroyed(world: World, s: StructureEntity, killer: Side | null): void {
  s.repair = null;
  if (killer === 'ATT' && s.side === 'DEF') {
    const cls = STRUCTURE_BOUNTY_CLASS[s.type];
    earn(world, 'ATT', ECONOMY.structureBounty[cls], cls);
    if (isBuilding(s.type) && BUILDINGS[s.type].role === 'economy') {
      earn(world, 'ATT', ECONOMY.economyBuildingBounty, 'building');
    }
  }
  if (killer === 'DEF' && s.side === 'ATT' && isBuilding(s.type)) {
    earn(world, 'DEF', ECONOMY.attBuildingBounty, 'building');
  }
  clearQueueOf(world, s.id);
}
