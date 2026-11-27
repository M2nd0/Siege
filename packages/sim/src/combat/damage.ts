import { COMBAT, type EntityId, type Side } from '@siege/shared';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { DeathCause } from '../world/events';
import type { World } from '../world/world';
import {
  destroyStructure,
  distToRect,
  isStructureTargetable,
  updateStage,
} from '../structures/structures';
import { statusA, statusB } from './status';

/** What a hit carries: damage after attacker multipliers and the per-target-type multipliers. */
export interface HitSource {
  id: EntityId | 0;
  side: Side | null;
  damage: number;
  vsStructures: number;
  vsUnits: number;
  /** Origin of the hit (death impulse direction). */
  x: number;
  z: number;
}

/** attackerMult × outgoing status multipliers (weaken, buff) of a unit at the current tick. */
export function attackerMultiplier(world: World, u: UnitEntity): number {
  const now = world.tick;
  return (1 - statusA(u.statuses, 'weaken', now)) * (1 + statusB(u.statuses, 'buff', now));
}

/**
 * `final = base × attackerMult × vsTypeMult × (1 − armor) × statusMults` (TECH_PLAN §5.4).
 * `src.damage` already contains base × attackerMult × the attacker's own status mults.
 */
export function finalDamage(
  world: World,
  target: UnitEntity | StructureEntity,
  src: HitSource,
): number {
  const vsType = target.kind === 'Structure' ? src.vsStructures : src.vsUnits;
  const vulnerable = statusA(target.statuses, 'vulnerable', world.tick);
  return src.damage * vsType * (1 - target.armor) * (1 + vulnerable);
}

export function isAlive(e: UnitEntity | StructureEntity): boolean {
  return e.kind === 'Unit' ? e.alive : isStructureTargetable(e);
}

/** Applies raw damage; emits `damage` and, at 0 HP, `death` (TECH_PLAN §5.4). */
export function applyDamage(
  world: World,
  target: UnitEntity | StructureEntity,
  amount: number,
  src: Pick<HitSource, 'id' | 'side' | 'x' | 'z'>,
  cause: DeathCause,
): number {
  if (amount <= 0 || !isAlive(target)) return 0;
  const dealt = Math.min(amount, target.hp);
  target.hp -= amount;
  world.events.push({
    t: 'damage',
    id: target.id,
    sourceId: src.id,
    amount: dealt,
    x: target.pos.x,
    z: target.pos.z,
  });
  if (target.kind === 'Structure') {
    if (target.hp <= 0) destroyStructure(world, target, src.side, cause);
    else updateStage(world, target);
    return dealt;
  }
  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    let dx = target.pos.x - src.x;
    let dz = target.pos.z - src.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    } else {
      dx = 0;
      dz = 0;
    }
    const mag = Math.min(COMBAT.deathImpulseMax, amount * COMBAT.deathImpulsePerDamage);
    world.events.push({
      t: 'death',
      id: target.id,
      cause,
      killerSide: src.side,
      impulse: { x: dx * mag, y: mag * 0.5, z: dz * mag },
    });
    // Bounties are paid here from P2-7 on (TECH_PLAN §5.8).
  }
  return dealt;
}

/** Applies a hit with the full damage formula. */
export function hit(
  world: World,
  target: UnitEntity | StructureEntity,
  src: HitSource,
  cause: DeathCause,
): number {
  return applyDamage(world, target, finalDamage(world, target, src), src, cause);
}

/** Damages every enemy unit and structure within `radius` of (x,z). */
export function hitArea(
  world: World,
  x: number,
  z: number,
  radius: number,
  src: HitSource,
  cause: DeathCause,
): void {
  const victims: (UnitEntity | StructureEntity)[] = [];
  world.grid.query(x, z, radius + 3, (_i, u) => {
    if (
      u.alive &&
      u.side !== src.side &&
      Math.hypot(u.pos.x - x, u.pos.z - z) <= radius + u.radius
    ) {
      victims.push(u);
    }
  });
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.side !== src.side && isStructureTargetable(e)) {
      if (distToRect(x, z, e.rect) <= radius) victims.push(e);
    }
  }
  for (const v of victims) hit(world, v, src, cause);
}
