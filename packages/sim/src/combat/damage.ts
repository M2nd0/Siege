import {
  COMBAT,
  HERO_ABILITIES,
  HeroButton,
  UNIT_RULES,
  UNIT_STATS,
  VS_TYPE_MULT,
  type EntityId,
  type HitEffectDef,
  type Side,
  type StructureType,
  type UnitType,
} from '@siege/shared';
import type { HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { DeathCause } from '../world/events';
import type { World } from '../world/world';
import {
  destroyStructure,
  distToRect,
  isStructureTargetable,
  updateStage,
} from '../structures/structures';
import { secondsToTicks } from '../time';
import { onStructureDamaged, onUnitKilled } from './hooks';
import { campDamageMult } from '../structures/camp';
import { applyStatus, statusA, statusB } from './status';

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
  /** Attacker type for `VS_TYPE_MULT` (TECH_PLAN §5.4). */
  attackerType?: UnitType | StructureType | null;
  /** Ranged hits are reduced by the shieldbearer aura. */
  ranged?: boolean;
  /** Statuses applied to every unit hit (magic tower). */
  effects?: readonly HitEffectDef[];
  /** Extra multiplier per target type (hero Fire Arrow ×3 vs wood walls, siege, …). */
  vsTargetMult?: Partial<Record<UnitType | StructureType, number>>;
}

export type Damageable = UnitEntity | StructureEntity | HeroEntity;

/** attackerMult × outgoing status multipliers (weaken, buff) of a unit at the current tick. */
export function attackerMultiplier(world: World, u: { statuses: UnitEntity['statuses'] }): number {
  const now = world.tick;
  return (1 - statusA(u.statuses, 'weaken', now)) * (1 + statusB(u.statuses, 'buff', now));
}

/** Shieldbearer aura: an allied shieldbearer within 4 m (TECH_PLAN §6.3). Does not stack. */
export function hasShieldAura(world: World, t: UnitEntity): boolean {
  const r = UNIT_RULES.shieldbearer.auraRadius;
  let found = false;
  world.grid.query(t.pos.x, t.pos.z, r, (_i, o) => {
    if (found || o.type !== 'shieldbearer' || !o.alive || o.side !== t.side) return;
    if (Math.hypot(o.pos.x - t.pos.x, o.pos.z - t.pos.z) <= r) found = true;
  });
  return found;
}

/**
 * `final = base × attackerMult × vsTypeMult × (1 − armor) × statusMults` (TECH_PLAN §5.4).
 * `src.damage` already contains base × attackerMult × the attacker's own status mults.
 */
export function finalDamage(world: World, target: Damageable, src: HitSource): number {
  if (target.kind === 'Structure' && target.type === 'core' && ignoresCore(src)) return 0;
  let vsType = target.kind === 'Structure' ? src.vsStructures : src.vsUnits;
  if (src.attackerType && target.kind !== 'Hero') {
    vsType *= VS_TYPE_MULT[src.attackerType]?.[target.type] ?? 1;
  }
  if (src.vsTargetMult && target.kind !== 'Hero') vsType *= src.vsTargetMult[target.type] ?? 1;
  const vulnerable = statusA(target.statuses, 'vulnerable', world.tick);
  let dmg = src.damage * vsType * (1 - target.armor) * (1 + vulnerable);
  if (target.kind === 'Structure') dmg *= campDamageMult(world, target, src.side);
  if (target.kind === 'Hero') dmg *= heroBlockFactor(target, src.x, src.z);
  if (src.ranged && target.kind === 'Unit' && hasShieldAura(world, target)) {
    dmg *= 1 - UNIT_RULES.shieldbearer.rangedReduction;
  }
  return dmg;
}

/**
 * Knight block (TECH_PLAN §7.2): a hit from the frontal 120° while RMB is held takes −80 %.
 * `x, z` is the hit origin.
 */
export function heroBlockFactor(h: HeroEntity, x: number, z: number): number {
  if (h.heroClass !== 'knight' || !(h.hc.buttons & HeroButton.RMB)) {
    return 1;
  }
  const b = HERO_ABILITIES.knight.block;
  const dx = x - h.pos.x;
  const dz = z - h.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 1 - b.reduction;
  const cos = (dx * Math.sin(h.rot) + dz * Math.cos(h.rot)) / d;
  return cos >= Math.cos(((b.arcDeg / 2) * Math.PI) / 180) ? 1 - b.reduction : 1;
}

export function isAlive(e: Damageable): boolean {
  return e.kind === 'Structure' ? isStructureTargetable(e) : e.alive;
}

/** Applies raw damage; emits `damage` and, at 0 HP, `death` (TECH_PLAN §5.4). */
export function applyDamage(
  world: World,
  target: Damageable,
  amount: number,
  src: Pick<HitSource, 'id' | 'side' | 'x' | 'z'>,
  cause: DeathCause,
): number {
  if (amount <= 0 || !isAlive(target)) return 0;
  // Immortal units (wall archers) take no damage; their wall's fall kills them instead.
  if (target.kind === 'Unit' && UNIT_STATS[target.type].immortal) return 0;
  if (target.kind === 'Hero') {
    // Dodge i-frames (TECH_PLAN §7.1).
    if (world.tick < target.hc.iframeUntil) return 0;
    target.hc.lastDamageTick = world.tick;
  }
  const dealt = Math.min(amount, target.hp);
  target.hp -= amount;
  if (target.kind === 'Unit') {
    target.combat.lastHitTick = world.tick;
    target.combat.lastHitBy = src.id;
  }
  world.events.push({
    t: 'damage',
    id: target.id,
    sourceId: src.id,
    amount: dealt,
    x: target.pos.x,
    z: target.pos.z,
  });
  if (target.kind === 'Structure') {
    onStructureDamaged(world, target, src.side, dealt);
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
    onUnitKilled(world, target, src.side);
  }
  return dealt;
}

/** The hit comes from a unit type that can never damage the core (catapult, DECISIONS P6). */
function ignoresCore(src: HitSource): boolean {
  const t = src.attackerType;
  return !!t && t in UNIT_STATS && UNIT_STATS[t as UnitType].ignoresCore;
}

/** Applies a hit with the full damage formula and its on-hit statuses. */
export function hit(world: World, target: Damageable, src: HitSource, cause: DeathCause): number {
  const dealt = applyDamage(world, target, finalDamage(world, target, src), src, cause);
  if (src.effects && target.kind !== 'Structure' && target.alive) {
    for (const e of src.effects) {
      applyStatus(
        target.statuses,
        e.status,
        world.tick,
        secondsToTicks(e.seconds),
        e.value,
        0,
        src.id,
      );
    }
  }
  return dealt;
}

/**
 * Damages every enemy unit, hero and structure within `radius` of (x,z). Returns the units
 * and heroes hit.
 */
export function hitArea(
  world: World,
  x: number,
  z: number,
  radius: number,
  src: HitSource,
  cause: DeathCause,
): (UnitEntity | HeroEntity)[] {
  const units: (UnitEntity | HeroEntity)[] = [];
  world.grid.query(x, z, radius + 3, (_i, u) => {
    if (
      u.alive &&
      u.side !== src.side &&
      Math.hypot(u.pos.x - x, u.pos.z - z) <= radius + u.radius
    ) {
      units.push(u);
    }
  });
  for (const h of world.heroList) {
    if (h.alive && h.side !== src.side && Math.hypot(h.pos.x - x, h.pos.z - z) <= radius + h.radius)
      units.push(h);
  }
  const structures: StructureEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.side !== src.side && isStructureTargetable(e)) {
      if (distToRect(x, z, e.rect) <= radius) structures.push(e);
    }
  }
  for (const v of units) hit(world, v, src, cause);
  for (const v of structures) hit(world, v, src, cause);
  return units;
}
