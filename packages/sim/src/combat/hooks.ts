import {
  BUILDINGS,
  ECONOMY,
  SIEGE_TOWER,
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
import { applyDamage } from './damage';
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
  if (u.kind === 'Unit' && u.type === 'siegeTower') removeOwnedLinks(world, u.id);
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
  if (s.type === 'ladder') removeOwnedLinks(world, s.id);
  if (s.wallWalk) {
    // Ladders leaning on a breached segment lose their top.
    for (const e of world.entities.values()) {
      if (e.kind === 'Structure' && e.type === 'ladder' && e.alive && e.attachedTo === s.id) {
        applyDamage(world, e, e.hp, { id: 0, side: null, x: e.pos.x, z: e.pos.z }, 'other');
      }
    }
  }
}

/**
 * Removes the climb links of a ladder or siege tower. Units on them fall to the ground
 * below and take fall damage (TECH_PLAN §5.6).
 */
export function removeOwnedLinks(world: World, ownerId: number): void {
  const nav = world.nav;
  const removed = new Set<number>();
  for (const l of nav.links) {
    if (l && l.ownerId === ownerId) {
      removed.add(l.id);
      nav.removeLink(l.id);
    }
  }
  if (removed.size === 0) return;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Unit' || !e.alive || !e.move.link || !removed.has(e.move.link.linkId)) {
      continue;
    }
    e.move.link = null;
    e.layer = 0;
    e.move.path = null;
    if (e.move.mode === 'path' || e.move.mode === 'goal') e.move.mode = 'idle';
    applyDamage(
      world,
      e,
      SIEGE_TOWER.fallDamage,
      { id: 0, side: null, x: e.pos.x, z: e.pos.z },
      'fall',
    );
  }
}
