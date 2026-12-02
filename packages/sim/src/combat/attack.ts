import { COMBAT, yawOf } from '@siege/shared';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { attackerMultiplier, hit, hitArea, type HitSource } from './damage';
import { spawnProjectile } from './projectiles';
import { hasStatus } from './status';
import { onMeleeHit } from '../units/specials';
import { canSeeTarget, inAttackRange, isValidTarget, targetPoint } from './targeting';

const windupTicks = (): number => secondsToTicks(COMBAT.meleeWindup);

export function hitSourceOf(world: World, u: UnitEntity): HitSource {
  const a = u.attack!;
  return {
    id: u.id,
    side: u.side,
    damage: a.damage * attackerMultiplier(world, u),
    vsStructures: a.vsStructures,
    vsUnits: a.vsUnits,
    x: u.pos.x,
    z: u.pos.z,
    attackerType: u.type,
    ranged: a.kind === 'ranged',
  };
}

/**
 * Cooldown-based attacks (TECH_PLAN §5.4). Melee hits land after a 0.3 s wind-up if the
 * target is still within range + 0.5 m; ranged attacks spawn a projectile.
 */
export function updateAttacks(world: World): void {
  const now = world.tick;
  for (const u of world.units) {
    const a = u.attack;
    if (!a || !u.alive) continue;
    const c = u.combat;
    if (hasStatus(u.statuses, 'stun', now) || u.move.link) {
      c.windupEndTick = -1;
      continue;
    }
    if (c.windupEndTick >= 0 && now >= c.windupEndTick) {
      c.windupEndTick = -1;
      const t = c.windupTargetId ? world.entities.get(c.windupTargetId) : undefined;
      if (isValidTarget(world, u, t) && inAttackRange(u, t, COMBAT.meleeRangeTolerance)) {
        const src = hitSourceOf(world, u);
        let victims: (UnitEntity | HeroEntity)[] = [];
        if (a.aoeRadius > 0) {
          const p = targetPoint(u, t);
          victims = hitArea(world, p.x, p.z, a.aoeRadius, src, 'aoe');
        } else {
          hit(world, t, src, 'melee');
          if (t.kind !== 'Structure') victims = [t];
        }
        onMeleeHit(world, u, victims);
      }
    }
    if (c.windupEndTick >= 0 || now < c.nextAttackTick || !c.targetId) continue;
    const t = world.entities.get(c.targetId);
    if (!isValidTarget(world, u, t) || !inAttackRange(u, t)) continue;
    if (!canSeeTarget(world, u, t)) continue; // no shooting into the unseen
    const p = targetPoint(u, t);
    if (p.x !== u.pos.x || p.z !== u.pos.z) u.rot = yawOf({ x: p.x - u.pos.x, z: p.z - u.pos.z });
    c.nextAttackTick = now + a.intervalTicks;
    c.lastAttackTick = now;
    world.events.push({ t: 'attack', id: u.id, targetId: t.id });
    if (a.kind === 'melee') {
      c.windupEndTick = now + windupTicks();
      c.windupTargetId = t.id;
    } else {
      spawnProjectile(world, u, t, hitSourceOf(world, u));
    }
  }
}
