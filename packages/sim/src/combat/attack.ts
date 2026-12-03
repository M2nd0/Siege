import { COMBAT, yawOf } from '@siege/shared';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { attackerMultiplier, hit, hitArea, type HitSource } from './damage';
import { spawnProjectile } from './projectiles';
import { hasStatus } from './status';
import { onMeleeHit } from '../units/specials';
import { canSeeTarget, inAttackRange, isValidTarget, targetPoint } from './targeting';

const windupTicks = (kind: 'melee' | 'ranged'): number =>
  secondsToTicks(kind === 'melee' ? COMBAT.meleeWindup : COMBAT.rangedWindup);
const backswingTicks = (kind: 'melee' | 'ranged'): number => secondsToTicks(COMBAT.backswing[kind]);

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
 * Cooldown-based attacks (TECH_PLAN §5.4, UNIT_CONTROL v1.2 C6): wind-up → release →
 * backswing, all from balance data. The `attack` event marks the start (attackStart, C10).
 * At release a melee hit lands if the target is still within range + tolerance; a ranged
 * attack spawns its projectile (it flies with travel time and can miss). A release is
 * cancelled when the target died or became invalid. The unit stands still during the
 * wind-up and the backswing (movement checks `windupEndTick` / `recoverUntil`).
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
    if (c.windupEndTick >= 0 && now >= c.windupEndTick) release(world, u);
    if (c.windupEndTick >= 0 || now < c.nextAttackTick || !c.targetId) continue;
    const t = world.entities.get(c.targetId);
    if (!isValidTarget(world, u, t) || !inAttackRange(u, t)) continue;
    if (!canSeeTarget(world, u, t)) continue; // no shooting into the unseen
    const p = targetPoint(u, t);
    if (p.x !== u.pos.x || p.z !== u.pos.z) u.rot = yawOf({ x: p.x - u.pos.x, z: p.z - u.pos.z });
    c.nextAttackTick = now + a.intervalTicks;
    c.lastAttackTick = now;
    world.events.push({ t: 'attack', id: u.id, targetId: t.id });
    c.windupEndTick = now + windupTicks(a.kind);
    c.windupTargetId = t.id;
    if (c.windupEndTick <= now) release(world, u);
  }
}

function release(world: World, u: UnitEntity): void {
  const a = u.attack!;
  const c = u.combat;
  c.windupEndTick = -1;
  c.recoverUntil = world.tick + backswingTicks(a.kind);
  const t = c.windupTargetId ? world.entities.get(c.windupTargetId) : undefined;
  if (!isValidTarget(world, u, t) || !inAttackRange(u, t, COMBAT.meleeRangeTolerance)) return;
  if (a.kind === 'ranged') {
    spawnProjectile(world, u, t, hitSourceOf(world, u));
    return;
  }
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
