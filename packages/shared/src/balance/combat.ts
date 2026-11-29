import type { ProjectileType } from '../entityTypes';

/** Generic combat tuning (TECH_PLAN §5.4). */
export const COMBAT = {
  /** Melee aggro range = attack range + this (m). Ranged aggro range = attack range. */
  meleeAggroBonus: 6,
  /** Targets are re-evaluated every this many ticks. */
  retargetTicks: 5,
  /** Melee damage lands after this wind-up (s). */
  meleeWindup: 0.3,
  /** Melee hit still lands if the target is within range + this (m). */
  meleeRangeTolerance: 0.5,
  /** Projectile speeds (m/s). Stones are ballistic with a fixed flight time instead. */
  projectileSpeed: { arrow: 45, bolt: 55, magic: 30, stone: 0 } satisfies Record<
    ProjectileType,
    number
  >,
  /** Catapult stone flight time (s). */
  stoneFlightTime: 2.2,
  /** Projectiles disappear this far beyond their aim point (m). */
  projectileOvershoot: 3,
  /** Height above the feet where projectiles start and aim (m). */
  projectileLaunchHeight: 1.2,
  projectileAimHeight: 1.0,
  /** A projectile hits a unit if its height is within this of the unit's body centre (m). */
  projectileHitHalfHeight: 1.3,
  /** Height of a unit's body centre above its feet (m). */
  bodyCenterHeight: 0.9,
  /** Knockback displacement duration (s). */
  knockbackDuration: 0.3,
  /** Death event impulse (client ragdolls): magnitude per point of the killing hit, capped. */
  deathImpulsePerDamage: 0.05,
  deathImpulseMax: 8,
  /** Radial knockback of explosions on the units and heroes they hit (m). */
  explosionKnockback: { stone: 1.5, fireball: 2, meteor: 4 },
} as const;
