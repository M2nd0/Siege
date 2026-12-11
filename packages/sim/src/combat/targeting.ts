import {
  COMBAT,
  ORDERS,
  SIEGE_UNIT_TYPES,
  UNIT_ROLE,
  UNIT_STATS,
  type EntityId,
  type TargetPriority,
} from '@siege/shared';
import type { Entity, HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { closestOnRect, distToRect, isStructureTargetable } from '../structures/structures';
import { hasStatus } from './status';
import { isKnownToAtt, seenBySide } from '../fog/reveal';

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
    if (UNIT_STATS[t.type].immortal) return false;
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
  // Siege artillery (catapult) shoots at structures its side knows of: they do not move, so it
  // needs no spotter in its 14 m sight to use its 45 m range (DECISIONS 2026-12-08).
  if (t.kind === 'Structure' && u.attack?.prefersStructures) {
    return u.side !== 'ATT' || t.side !== 'DEF' || isKnownToAtt(world, t);
  }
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

/** A wall: passive blocking structure that is neither a gate nor the core. */
function isPlainWall(t: Target): boolean {
  return t.kind === 'Structure' && t.blocks && !t.aggroTarget && !t.gate && t.type !== 'core';
}

/**
 * Only units that run on their own (an automatic wave, or the flow field to the core) hit
 * walls without being told (gates and the core are always fair game). A unit under a commander order (Move, Fight,
 * Patrol, Guard) or idle never does: it needs an explicit Attack order on the wall or gate
 * (DECISIONS 2026-12-09 "Nobody attacks walls unless ordered").
 */
export function breaksWallsByItself(u: UnitEntity): boolean {
  return u.waveId !== 0 || u.move.mode === 'flow' || u.move.mode === 'route';
}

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

/** C3: how far an auto-engaging unit may chase from its engage point (0 = never chases). */
export function leashOf(u: UnitEntity): number {
  return u.stance.move === 'holdPosition' ? 0 : COMBAT.leash;
}

/** Sets a unit's target, stamping the acquire tick, stall watch and leash anchor (C2, C3). */
export function setTarget(world: World, u: UnitEntity, id: EntityId | 0): void {
  const c = u.combat;
  if (id === c.targetId) return;
  c.targetId = id;
  c.acquiredTick = world.tick;
  c.stallTick = world.tick;
  const t = id ? world.entities.get(id) : undefined;
  c.stallReach = t ? reachAny(u, t) : 0;
  if (id && !c.anchorSet) {
    c.anchorX = u.pos.x;
    c.anchorZ = u.pos.z;
    c.anchorSet = true;
    c.returning = false;
  }
}

function reachAny(u: UnitEntity, t: Entity): number {
  return t.kind === 'Unit' || t.kind === 'Hero' || t.kind === 'Structure' ? reach(u, t) : 0;
}

/** Drops an auto target and ignores it for a while (leash break, stall, no melee slot). */
export function dropTarget(world: World, u: UnitEntity): void {
  const c = u.combat;
  if (c.targetId) {
    c.ignoreId = c.targetId;
    c.ignoreUntil = world.tick + COMBAT.ignoreTicks;
  }
  setTarget(world, u, 0);
}

/**
 * Target selection (TECH_PLAN §5.4, UNIT_CONTROL v1.2 §6): every `retargetTicks` (staggered
 * by id) each combat unit picks a target by its class priority (C2) within its acquisition
 * range. Walls, gates and the core are attacked only when they block the unit's path or are
 * an explicit order target. Commander attack orders keep their target. An auto target is not
 * switched for `targetSwitchTicks` (no flicker), and is dropped when the unit runs past its
 * leash or stalls (C3).
 */
export function updateTargeting(world: World): void {
  const now = world.tick;
  for (const u of world.units) {
    if (!u.attack || !u.alive) continue;
    const c = u.combat;
    const cur = c.targetId ? world.entities.get(c.targetId) : undefined;
    // Auto-acquired targets are dropped once out of sight; ordered ones are kept.
    const curValid = isValidTarget(world, u, cur) && (c.forced || canSeeTarget(world, u, cur));
    if (!curValid && c.targetId) {
      c.forced = false;
      setTarget(world, u, 0);
    }
    if (c.forced) {
      c.anchorSet = false;
      c.returning = false;
      continue;
    }
    if (curValid && !inAttackRange(u, cur)) {
      const leash = leashOf(u);
      const away = Math.hypot(u.pos.x - c.anchorX, u.pos.z - c.anchorZ);
      if (c.anchorSet && away > leash && cur.id !== u.move.obstructionId) {
        dropTarget(world, u);
      } else if (now - c.stallTick >= COMBAT.stallTicks) {
        const r = reach(u, cur);
        if (c.lastAttackTick < c.stallTick && r > c.stallReach - COMBAT.stallMinGain) {
          dropTarget(world, u);
        } else {
          c.stallTick = now;
          c.stallReach = r;
        }
      }
    } else if (curValid) {
      c.stallTick = now;
      c.stallReach = reach(u, cur);
    }
    const onTick = (now + u.id) % COMBAT.retargetTicks === 0;
    // A unit pushing against an obstruction keeps hitting it unless an enemy unit shows up.
    if (onTick || (c.targetId === 0 && u.move.obstructionId)) {
      const switchOk = c.targetId === 0 || now - c.acquiredTick >= COMBAT.targetSwitchTicks;
      if (switchOk) setTarget(world, u, pickTarget(world, u));
    }
    if (c.targetId === 0 && c.anchorSet) {
      // C3: back to the idle spot (orders resume by themselves).
      const idle = u.orders.length === 0 && u.move.mode === 'idle' && u.waveId === 0;
      const away = Math.hypot(u.pos.x - c.anchorX, u.pos.z - c.anchorZ);
      if (idle && away > 1) c.returning = true;
      else {
        c.anchorSet = false;
        c.returning = false;
      }
    }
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

/** A unit or hero that can hit `u` right now (ranged in range, or melee targeting it). */
function threatens(t: UnitEntity | HeroEntity, u: UnitEntity): boolean {
  if (t.kind === 'Hero') return true;
  const a = t.attack;
  if (!a || a.structuresOnly) return false;
  if (a.kind === 'ranged') {
    return Math.hypot(t.pos.x - u.pos.x, t.pos.z - u.pos.z) - t.radius - u.radius <= a.range + 1;
  }
  return t.combat.targetId === u.id;
}

/**
 * C2 class priority (lower first): ranged prefer units that can hit them > other units >
 * siege units > structures; melee/support prefer units > structures; siege prefer gates >
 * walls > towers > other structures > units.
 */
export function classRank(u: UnitEntity, t: Target): number {
  const role = UNIT_ROLE[u.type];
  if (role === 'siege') {
    if (t.kind !== 'Structure') return 4;
    if (t.gate) return 0;
    if (t.blocks && !t.aggroTarget && t.type !== 'core') return 1;
    if (t.aggroTarget) return 2;
    return 3;
  }
  if (t.kind === 'Structure') return 3;
  if (role !== 'ranged') return 0;
  if (t.kind === 'Unit' && SIEGE.includes(t.type)) return 2;
  return threatens(t, u) ? 0 : 1;
}

function pickTarget(world: World, u: UnitEntity): UnitEntity['id'] | 0 {
  const a = u.attack!;
  const now = world.tick;
  const ignored = (id: number): boolean => id === u.combat.ignoreId && now < u.combat.ignoreUntil;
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
  let bestCls = Infinity;
  /** C2 order: class, the type's own priority list, distance, id. */
  const consider = (o: Target, d: number): void => {
    const cls = classRank(u, o);
    const rank = priorityRank(a.priority, o);
    if (
      cls < bestCls ||
      (cls === bestCls &&
        (rank < bestRank ||
          (rank === bestRank && (d < bestD || (d === bestD && best !== null && o.id < best.id)))))
    ) {
      bestCls = cls;
      bestRank = rank;
      bestD = d;
      best = o;
    }
  };
  if (autoEngage && a.prefersStructures) {
    // Catapult: an enemy structure in range, walls and gates included (§5.6), by C2 class.
    const range = attackRange(u);
    // Under a commander order (or idle) a catapult never opens fire on plain walls by
    // itself; only an explicit attack order does. Gates, the core, towers and other aggro
    // structures stay automatic targets.
    const byItself = breaksWallsByItself(u);
    for (const e of world.entities.values()) {
      if (e.kind !== 'Structure' || ignored(e.id) || !isValidTarget(world, u, e)) continue;
      if (!byItself && isPlainWall(e)) continue;
      if (!canSeeTarget(world, u, e)) continue;
      const d = reach(u, e);
      if (d <= range && d >= a.minRange) consider(e, d);
    }
    return best ? (best as Target).id : 0;
  }
  if (autoEngage) {
    world.grid.query(u.pos.x, u.pos.z, aggro + 3, (_i, o) => {
      if (ignored(o.id) || !isValidTarget(world, u, o) || !canSeeTarget(world, u, o)) return;
      const d = reach(u, o);
      if (d > aggro || (a.minRange > 0 && d < a.minRange)) return;
      consider(o, d);
    });
    for (const h of world.heroList) {
      if (ignored(h.id) || !isValidTarget(world, u, h) || !canSeeTarget(world, u, h)) continue;
      const d = reach(u, h);
      if (d > aggro || (a.minRange > 0 && d < a.minRange)) continue;
      consider(h, d);
    }
    if (!best) {
      for (const e of world.entities.values()) {
        if (e.kind !== 'Structure' || !e.aggroTarget || ignored(e.id)) continue;
        if (!isValidTarget(world, u, e) || !canSeeTarget(world, u, e)) continue;
        const d = reach(u, e);
        if (d <= aggro) consider(e, d);
      }
    }
  }
  if (best) return (best as Target).id;
  const ob = u.move.obstructionId ? world.entities.get(u.move.obstructionId) : undefined;
  if (!isValidTarget(world, u, ob) || !canSeeTarget(world, u, ob)) return 0;
  // A plain wall in the way is hit only by units that run on their own.
  if (isPlainWall(ob) && !breaksWallsByItself(u)) return 0;
  return ob.id;
}
