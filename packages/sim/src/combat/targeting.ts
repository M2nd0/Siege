import { COMBAT } from '@siege/shared';
import type { Entity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { closestOnRect, distToRect, isStructureTargetable } from '../structures/structures';
import { hasStatus } from './status';

export type Target = UnitEntity | StructureEntity;

/** Surface-to-surface distance from a unit to a target (m). */
export function reach(u: UnitEntity, t: Target): number {
  if (t.kind === 'Unit')
    return Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z) - u.radius - t.radius;
  return distToRect(u.pos.x, u.pos.z, t.rect) - u.radius;
}

/** Point to aim at / walk to for a target. */
export function targetPoint(u: UnitEntity, t: Target): { x: number; z: number } {
  return t.kind === 'Unit' ? { x: t.pos.x, z: t.pos.z } : closestOnRect(u.pos.x, u.pos.z, t.rect);
}

/** Target is valid for this attacker: alive, enemy, visible, reachable layer for melee. */
export function isValidTarget(world: World, u: UnitEntity, t: Entity | undefined): t is Target {
  if (!t || t.side === u.side || !u.attack) return false;
  if (t.kind === 'Unit') {
    if (!t.alive || t.move.link) return false;
    if (hasStatus(t.statuses, 'invisible', world.tick)) return false;
  } else if (t.kind === 'Structure') {
    if (!isStructureTargetable(t)) return false;
  } else {
    return false;
  }
  if (u.attack.kind === 'melee' && t.layer !== u.layer) return false;
  return true;
}

/** Within attack range (plus `extra`), respecting the minimum range. */
export function inAttackRange(u: UnitEntity, t: Target, extra = 0): boolean {
  const a = u.attack;
  if (!a) return false;
  const r = reach(u, t);
  if (r > a.range + extra) return false;
  if (a.minRange > 0 && r < a.minRange) return false;
  return true;
}

/**
 * Target selection (TECH_PLAN §5.4): every `retargetTicks` each combat unit picks the nearest
 * valid enemy within aggro range. Enemy units and "aggro" structures (towers, ladders) are
 * candidates; walls, gates and the core are attacked only when they block the unit's path or
 * are an explicit order target. Commander attack-target orders keep their target.
 */
export function updateTargeting(world: World): void {
  const now = world.tick;
  for (const u of world.units) {
    if (!u.attack || !u.alive) continue;
    const c = u.combat;
    const cur = c.targetId ? world.entities.get(c.targetId) : undefined;
    const curValid = isValidTarget(world, u, cur);
    if (!curValid) {
      c.targetId = 0;
      c.forced = false;
    }
    if (c.forced) continue;
    // A unit pushing against an obstruction keeps hitting it unless an enemy unit shows up.
    if ((now + u.id) % COMBAT.retargetTicks !== 0 && curValid) continue;
    if ((now + u.id) % COMBAT.retargetTicks !== 0 && !u.move.obstructionId) continue;
    c.targetId = pickTarget(world, u);
  }
}

function pickTarget(world: World, u: UnitEntity): UnitEntity['id'] | 0 {
  const a = u.attack!;
  // Plain move orders do not auto-engage on the way (only the obstruction).
  const autoEngage = !(u.move.mode === 'path' && !u.move.engage);
  let best: Target | null = null;
  let bestD = Infinity;
  if (autoEngage) {
    world.grid.query(u.pos.x, u.pos.z, a.aggroRange + 3, (_i, o) => {
      if (!isValidTarget(world, u, o)) return;
      const d = reach(u, o);
      if (d <= a.aggroRange && d < bestD && (a.minRange === 0 || d >= a.minRange)) {
        bestD = d;
        best = o;
      }
    });
    if (!best) {
      for (const e of world.entities.values()) {
        if (e.kind !== 'Structure' || !e.aggroTarget || !isValidTarget(world, u, e)) continue;
        const d = reach(u, e);
        if (d <= a.aggroRange && d < bestD) {
          bestD = d;
          best = e;
        }
      }
    }
  }
  if (best) return (best as Target).id;
  const ob = u.move.obstructionId ? world.entities.get(u.move.obstructionId) : undefined;
  if (isValidTarget(world, u, ob)) return ob.id;
  return 0;
}
