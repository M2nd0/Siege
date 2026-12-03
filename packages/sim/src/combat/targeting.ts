import { COMBAT, ORDERS, SIEGE_UNIT_TYPES, UNIT_STATS, type TargetPriority } from '@siege/shared';
import type { Entity, HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { closestOnRect, distToRect, isStructureTargetable } from '../structures/structures';
import { hasStatus } from './status';
import { seenBySide } from '../fog/reveal';

/** A hero can be attacked: alive, not on a link, not invisible (TECH_PLAN §7.2 Smoke Bomb). */
export function isHeroTargetable(world: World, h: HeroEntity): boolean {
  return h.alive && !h.body.climb && !hasStatus(h.statuses, 'invisible', world.tick);
}

export type Target = UnitEntity | StructureEntity | HeroEntity;

/** Surface-to-surface distance from a unit to a target (m). */
export function reach(u: UnitEntity, t: Target): number {
  if (t.kind !== 'Structure')
    return Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z) - u.radius - t.radius;
  return distToRect(u.pos.x, u.pos.z, t.rect) - u.radius;
}

/** Point to aim at / walk to for a target. */
export function targetPoint(u: UnitEntity, t: Target): { x: number; z: number } {
  return targetPointFrom(u.pos.x, u.pos.z, t);
}

export function targetPointFrom(x: number, z: number, t: Target): { x: number; z: number } {
  return t.kind !== 'Structure' ? { x: t.pos.x, z: t.pos.z } : closestOnRect(x, z, t.rect);
}

/** Target is valid for this attacker: alive, enemy, visible, reachable layer for melee. */
export function isValidTarget(world: World, u: UnitEntity, t: Entity | undefined): t is Target {
  if (!t || t.side === u.side || !u.attack) return false;
  if (t.kind === 'Unit') {
    if (!t.alive || t.move.link || t.underground || u.attack.structuresOnly) return false;
    if (hasStatus(t.statuses, 'invisible', world.tick)) return false;
  } else if (t.kind === 'Structure') {
    if (!isStructureTargetable(t)) return false;
    if (t.type === 'core' && u.attack.ignoresCore) return false;
  } else if (t.kind === 'Hero') {
    if (!isHeroTargetable(world, t) || u.attack.structuresOnly) return false;
  } else {
    return false;
  }
  if (u.attack.kind === 'melee' && t.layer !== u.layer) return false;
  return true;
}

/**
 * Line of sight (DECISIONS "LOS"): a unit only acquires and fires at enemies its side can see.
 * Ordered targets are kept while unseen (the unit walks toward them) but not shot at.
 */
export function canSeeTarget(world: World, u: UnitEntity, t: Target): boolean {
  return seenBySide(world, u.side, t);
}

/**
 * The attacker's type rules allow this target at all: rams and catapults attack structures
 * only, catapults never the core (DECISIONS P6). Visibility and range are not checked.
 */
export function canEverAttack(u: UnitEntity, t: Entity): boolean {
  if (!u.attack) return false;
  if (t.kind === 'Unit' || t.kind === 'Hero') return !u.attack.structuresOnly;
  if (t.kind === 'Structure') return !(t.type === 'core' && u.attack.ignoresCore);
  return false;
}

/** Attack range including the wall-walk bonus (crossbowman +5 m, TECH_PLAN §6.4). */
export function attackRange(u: UnitEntity): number {
  const a = u.attack;
  if (!a) return 0;
  return a.range + (u.layer === 1 ? a.wallWalkRangeBonus : 0);
}

function aggroRange(u: UnitEntity): number {
  const a = u.attack!;
  return a.aggroRange + (u.layer === 1 ? a.wallWalkRangeBonus : 0);
}

const SIEGE: readonly string[] = SIEGE_UNIT_TYPES;

/** Index of the first priority entry the target matches; list length if none (§5.4). */
export function priorityRank(list: readonly TargetPriority[], t: Target): number {
  if (list.length === 0 || t.kind === 'Structure') return list.length;
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    if (t.kind === 'Hero') {
      if (p === 'hero') return i;
      continue;
    }
    if (
      p === t.type ||
      (p === 'infantry' && UNIT_STATS[t.type].size === 'infantry') ||
      (p === 'siege' && SIEGE.includes(t.type)) ||
      (p === 'troll' && t.type === 'troll')
    ) {
      return i;
    }
  }
  return list.length;
}

/** Within attack range (plus `extra`), respecting the minimum range. */
export function inAttackRange(u: UnitEntity, t: Target, extra = 0): boolean {
  const a = u.attack;
  if (!a) return false;
  const r = reach(u, t);
  if (r > attackRange(u) + extra) return false;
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
    // Auto-acquired targets are dropped once out of sight; ordered ones are kept.
    const curValid = isValidTarget(world, u, cur) && (c.forced || canSeeTarget(world, u, cur));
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

/**
 * Roam stance (§3 Move): a ranged unit on a plain Move keeps walking and shoots what it can
 * reach on the way, instead of ignoring enemies.
 */
export function roamsWhileMoving(u: UnitEntity): boolean {
  const m = u.move;
  return (
    u.stance.move === 'roam' &&
    u.stance.fire === 'fireAtWill' &&
    u.attack?.kind === 'ranged' &&
    (m.mode === 'goal' || m.mode === 'path') &&
    !m.engage &&
    !u.combat.forced
  );
}

function pickTarget(world: World, u: UnitEntity): UnitEntity['id'] | 0 {
  const a = u.attack!;
  const aggro = aggroRange(u);
  // holdFire (O5): never opens fire by itself, not even at an obstruction.
  if (u.stance.fire === 'holdFire') return 0;
  // Plain move orders do not auto-engage on the way (only the obstruction).
  let autoEngage =
    !((u.move.mode === 'path' || u.move.mode === 'goal') && !u.move.engage) || roamsWhileMoving(u);
  if (u.stance.fire === 'returnFire') {
    // returnFire: only shoots at whoever hit the unit a moment ago.
    if (world.tick - u.combat.lastHitTick > ORDERS.returnFireTicks) autoEngage = false;
    else {
      const foe = world.entities.get(u.combat.lastHitBy as UnitEntity['id']);
      if (isValidTarget(world, u, foe) && canSeeTarget(world, u, foe) && reach(u, foe) <= aggro) {
        return foe.id;
      }
    }
  }
  let best: Target | null = null;
  let bestD = Infinity;
  let bestRank = Infinity;
  if (autoEngage && a.prefersStructures) {
    // Catapult: the nearest enemy structure in range, walls and gates included (§5.6).
    const range = attackRange(u);
    for (const e of world.entities.values()) {
      if (e.kind !== 'Structure' || !isValidTarget(world, u, e)) continue;
      if (!canSeeTarget(world, u, e)) continue;
      const d = reach(u, e);
      if (d <= range && d >= a.minRange && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best ? (best as Target).id : 0;
  }
  if (autoEngage) {
    world.grid.query(u.pos.x, u.pos.z, aggro + 3, (_i, o) => {
      if (!isValidTarget(world, u, o) || !canSeeTarget(world, u, o)) return;
      const d = reach(u, o);
      if (d > aggro || (a.minRange > 0 && d < a.minRange)) return;
      const rank = priorityRank(a.priority, o);
      if (rank < bestRank || (rank === bestRank && d < bestD)) {
        bestRank = rank;
        bestD = d;
        best = o;
      }
    });
    for (const h of world.heroList) {
      if (!isValidTarget(world, u, h) || !canSeeTarget(world, u, h)) continue;
      const d = reach(u, h);
      if (d > aggro || (a.minRange > 0 && d < a.minRange)) continue;
      const rank = priorityRank(a.priority, h);
      if (rank < bestRank || (rank === bestRank && d < bestD)) {
        bestRank = rank;
        bestD = d;
        best = h;
      }
    }
    if (!best) {
      for (const e of world.entities.values()) {
        if (e.kind !== 'Structure' || !e.aggroTarget || !isValidTarget(world, u, e)) continue;
        if (!canSeeTarget(world, u, e)) continue;
        const d = reach(u, e);
        if (d <= aggro && d < bestD) {
          bestD = d;
          best = e;
        }
      }
    }
  }
  if (best) return (best as Target).id;
  const ob = u.move.obstructionId ? world.entities.get(u.move.obstructionId) : undefined;
  if (isValidTarget(world, u, ob) && canSeeTarget(world, u, ob)) return ob.id;
  return 0;
}
