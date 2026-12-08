import type { ProjectileType } from '../entityTypes';

/** Generic combat tuning (TECH_PLAN §5.4). */
export const COMBAT = {
  /** Melee aggro range = attack range + this (m). Ranged aggro range = attack range. */
  meleeAggroBonus: 6,
  /** Targets are re-evaluated every this many ticks. */
  retargetTicks: 5,
  /** Melee damage lands after this wind-up (s). */
  meleeWindup: 0.3,
  /**
   * U4 (UNIT_CONTROL v1.2 C6): ranged wind-up before release (s) and the backswing after a
   * release (s) during which the unit does not move. Melee wind-up is `meleeWindup`.
   */
  rangedWindup: 0.15,
  backswing: { melee: 0.2, ranged: 0.15 },
  /** C1: ranged acquisition range = attack range × this (melee: range + meleeAggroBonus). */
  rangedAcquireFactor: 1.3,
  /** C3: an auto-engaging unit chases at most this far from where it started engaging (m). */
  leash: 12,
  /** C2: a unit does not switch to another target sooner than this (ticks), unless it died. */
  targetSwitchTicks: 20,
  /**
   * C3/C4: an auto target the unit neither attacked nor got closer to (by `stallMinGain` m)
   * for this long (ticks) is dropped and ignored for `ignoreTicks`.
   */
  stallTicks: 30,
  stallMinGain: 0.25,
  ignoreTicks: 40,
  /** C4 melee slots: ring gap (m) beyond the two radii, slot width factor, retry (ticks). */
  meleeSlotGap: 0.05,
  meleeSlotWidth: 1.05,
  meleeSlotRetryTicks: 10,
  /** C4: a slot more than this angle (rad) around the target is reached by orbiting outside. */
  meleeOrbitAngle: 0.6,
  /** C4: slot choice cost (m) per ring outwards (inner rings fill first). */
  meleeOuterRingCost: 1,
  /** C4: attackers without a slot wait this far (m) from the target's edge. */
  meleeSlotWait: 2.5,
  /** C5: a ranged unit that has to close in stops at range × this. */
  rangedStopFactor: 0.9,
  /** A unit with a minimum range (catapult) closer than that to its target backs off to min range + this (m). */
  minRangeBackoff: 2,
  /**
   * Fight through enemy structures (U4 extra): a siege unit breaches a wall/gate on the
   * direct route when the way around is longer than direct × this (others only without a
   * way around).
   */
  breachDetourFactor: 1.5,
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
