import { CAMP, WATCH_TOWER, Zone, isBuildingType } from '@siege/shared';
import { hit } from '../combat/damage';
import { hasStatus } from '../combat/status';
import { isHeroTargetable } from '../combat/targeting';
import { isFinishedBuilding } from '../economy/economy';
import { secondsToTicks } from '../time';
import type { HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { distToRect } from './structures';

/**
 * Attacker camp protection (v1.1 §5.3): ×0.4 damage to base-zone ATT buildings from DEF units
 * and heroes, camp watch fire, and the "camp under attack" alarm.
 */

/** The ATT building stands in the base zone (its centre cell); the War Camp always counts. */
export function inAttBase(world: World, s: StructureEntity): boolean {
  if (s.side !== 'ATT' || !isBuildingType(s.type)) return false;
  if (s.type === 'warCamp') return true;
  const N = world.map.size;
  const c = Math.floor(s.pos.z) * N + Math.floor(s.pos.x);
  return (world.map.zones[c]! & Zone.ATT_BASE) !== 0;
}

/** Damage multiplier for a hit by `by` on `s` (camp protection). */
export function campDamageMult(world: World, s: StructureEntity, by: string | null): number {
  return by === 'DEF' && inAttBase(world, s) ? CAMP.baseDamageMult : 1;
}

/** "Camp under attack": DEF damaged an ATT building; at most once per `alarmCooldown`. */
export function campAlarm(world: World, s: StructureEntity): void {
  if (world.tick < world.campAlarmTick) return;
  world.campAlarmTick = world.tick + secondsToTicks(CAMP.alarmCooldown);
  world.events.push({ t: 'camp_alarm', id: s.id, x: s.pos.x, z: s.pos.z });
}

type Target = UnitEntity | HeroEntity;

/** Watch towers shoot further than camp buildings (DECISIONS 2026-12-08). */
const watchRange = (s: StructureEntity): number =>
  s.type === 'watchTower' ? WATCH_TOWER.range : CAMP.watchRange;

function validTarget(world: World, s: StructureEntity, u: Target): boolean {
  if (u.side !== 'DEF') return false;
  if (u.kind === 'Unit') {
    if (!u.alive || u.underground || hasStatus(u.statuses, 'invisible', world.tick)) return false;
  } else if (!isHeroTargetable(world, u)) return false;
  if (!world.vis.isVisible('ATT', u.pos.x, u.pos.z)) return false;
  return distToRect(u.pos.x, u.pos.z, s.rect) <= watchRange(s);
}

/** Hero first, then the nearest unit. */
function pickTarget(world: World, s: StructureEntity): Target | null {
  let best: Target | null = null;
  let bestD = Infinity;
  for (const h of world.heroList) {
    if (!validTarget(world, s, h)) continue;
    const d = distToRect(h.pos.x, h.pos.z, s.rect);
    if (d < bestD) {
      best = h;
      bestD = d;
    }
  }
  if (best) return best;
  world.grid.query(s.pos.x, s.pos.z, watchRange(s) + 6, (_i, u) => {
    if (!validTarget(world, s, u)) return;
    const d = distToRect(u.pos.x, u.pos.z, s.rect);
    if (d < bestD || (d === bestD && best && u.id < best.id)) {
      best = u;
      bestD = d;
    }
  });
  return best;
}

/**
 * Camp watch: finished base-zone ATT buildings shoot DEF units within range (each tick). Watch
 * towers shoot wherever they stand (DECISIONS 2026-12-08).
 */
export function updateCampWatch(world: World): void {
  if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.alive || s.side !== 'ATT' || !isBuildingType(s.type)) continue;
    const tower = s.type === 'watchTower';
    if (!isFinishedBuilding(s) || world.tick < s.readyTick) continue;
    if (!tower && !inAttBase(world, s)) continue;
    const t = pickTarget(world, s);
    if (!t) continue;
    s.readyTick = world.tick + secondsToTicks(tower ? WATCH_TOWER.interval : CAMP.watchInterval);
    world.events.push({ t: 'attack', id: s.id, targetId: t.id });
    hit(
      world,
      t,
      {
        id: s.id,
        side: 'ATT',
        damage: tower ? WATCH_TOWER.damage : CAMP.watchDamage,
        vsStructures: 0,
        vsUnits: 1,
        x: s.pos.x,
        z: s.pos.z,
        ranged: true,
      },
      'projectile',
    );
  }
}
