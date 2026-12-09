import type { HeroClass } from '../entityTypes';

/**
 * Hero controller and shared hero rules (TECH_PLAN §7.1, §6.1). Respawn timing and the toggle /
 * exit delays are in `GLOBAL`.
 */
export const HERO = {
  /** Kinematic capsule. */
  radius: 0.4,
  height: 1.8,
  gravity: 20,
  jumpVelocity: 6.5,
  /** Highest step the capsule walks onto, and the largest drop it snaps down to (m). */
  stepUp: 0.5,
  stepDown: 0.6,
  /** Input substep (s). Server applies every input with this dt. */
  inputDt: 1 / 60,
  /** Max inputs taken from one batch; excess is dropped. */
  maxInputsPerBatch: 6,
  /** Inputs processed per tick (60 Hz / 20 Hz) and the catch-up burst allowance. */
  inputsPerTick: 3,
  inputBurst: 6,
  /** Queued inputs beyond this are dropped. */
  maxQueuedInputs: 12,
  /** Dodge: Shift tap. */
  dodgeDistance: 4,
  dodgeSeconds: 0.25,
  dodgeIframes: 0.2,
  dodgeCooldown: 4,
  /** Sprint-hold threshold on the client (tap shorter than this = dodge). */
  dodgeTapMs: 200,
  /** Link traversal: hero within this of the link's start cell centre, moving toward it. */
  linkTriggerRadius: 0.75,
  /** cos of the max angle between the move direction and the link direction. */
  linkTriggerCos: 0.5,
  /** Ladder climb speed (m/s, along the ladder); stairs and ramps use walk speed. */
  ladderClimbSpeed: 3,
  /** Gold price of a hero, paid when it is recruited at the hero building (2026-12-09). */
  cost: 500,
  /** The building that recruits the side's hero; only one hero per side at a time. */
  altar: { ATT: 'championTent', DEF: 'heroHall' },
  /** Damage multiplier: player-controlled / AI-controlled (TECH_PLAN §7.1). */
  playerDamageMult: 1,
  aiDamageMult: 1,
  /** Regeneration: fraction of maxHp per second after `regenDelay` s without damage (§7.3). */
  regenPerSec: 0.02,
  regenDelay: 5,
  /** Eye height above the feet (aim ray origin, m). */
  eyeHeight: 1.6,
  /** Hero projectiles start this far in front of the eye (m). */
  muzzleOffset: 0.6,
  /** Max flight time of straight hero projectiles without a range limit (s). */
  projectileMaxFlight: 3,
  /** Aim-point ray march step (m). */
  aimRayStep: 0.5,
  /** Spawn points (TECH_PLAN §7.1). */
  spawn: { ATT: { x: 240, z: 128 }, DEF: { x: 112, z: 122 } },
} as const;

export interface HeroClassStats {
  hp: number;
  armor: number;
  speed: number;
  sprintSpeed: number;
  /** Movement multiplier while RMB is held (block / aim / focus); 1 = none. */
  rmbMoveMult: number;
}

/** Class stats (TECH_PLAN §7.2). */
export const HERO_CLASS_STATS: Record<HeroClass, HeroClassStats> = {
  // Heroes are ordinary soldiers with a little more HP (user change 2026-12-02); +~15 % on
  // 2026-12-09 now that a hero costs 500 g.
  knight: { hp: 185, armor: 0, speed: 3.4, sprintSpeed: 4.4, rmbMoveMult: 0.5 },
  archer: { hp: 110, armor: 0, speed: 3.4, sprintSpeed: 4.4, rmbMoveMult: 0.6 },
  mage: { hp: 105, armor: 0, speed: 3.3, sprintSpeed: 4.3, rmbMoveMult: 1 },
  thief: { hp: 105, armor: 0, speed: 3.6, sprintSpeed: 4.6, rmbMoveMult: 0.5 },
};

/** Attacks and abilities per class (TECH_PLAN §7.2). Seconds, metres, HP, fractions. */
export const HERO_ABILITIES = {
  knight: {
    /** maxTargets: hit cap per swing, nearest first (P16-1). */
    sword: { arcDeg: 100, range: 2.5, damage: 15, interval: 0.9, maxTargets: 2 },
    block: { arcDeg: 120, reduction: 0.8 },
    shieldBash: {
      range: 3,
      arcDeg: 90,
      damage: 15,
      knockback: 2,
      stun: 1,
      cooldown: 10,
    },
    warCry: { radius: 10, speed: 0.2, damage: 0.25, seconds: 6, cooldown: 20 },
    charge: {
      distance: 12,
      seconds: 1.2,
      unitDamage: 120,
      knockback: 3,
      /** Hit radius around the knight for units on the way (m). */
      hitRadius: 0.8,
      structureDamage: 500,
      cooldown: 60,
    },
  },
  archer: {
    bow: {
      minCharge: 0.2,
      maxCharge: 1.0,
      minDamage: 6,
      maxDamage: 14,
      speed: 60,
      gravity: 9.8,
      /** Pause after a shot before the next charge starts (s). */
      recovery: 0.3,
    },
    volley: { arrows: 3, seconds: 1, damage: 10, cooldown: 8 },
    fireArrow: {
      damage: 60,
      burnDps: 15,
      burnSeconds: 5,
      /** ×3 vs wood walls, built gates, ladders, siege machines. */
      bonusMult: 3,
      cooldown: 12,
    },
    arrowRain: { range: 50, delay: 1.5, radius: 10, dps: 50, seconds: 5, cooldown: 60 },
  },
  mage: {
    bolt: { damage: 12, speed: 40, interval: 0.7 },
    fireball: { damage: 30, radius: 3, range: 40, speed: 30, cooldown: 7 },
    iceBlast: {
      range: 25,
      radius: 6,
      slow: 0.5,
      slowSeconds: 3,
      innerRadius: 2.5,
      stun: 1.5,
      cooldown: 14,
    },
    meteor: {
      range: 45,
      delay: 2.5,
      radius: 7,
      unitDamage: 400,
      structureDamage: 1200,
      cooldown: 75,
    },
  },
  thief: {
    dagger: { range: 2, arcDeg: 90, damage: 12, interval: 0.6, backstabArcDeg: 120, backstab: 2 },
    focus: { radius: 8 },
    disarmTraps: { radius: 8, cooldown: 15 },
    layTrap: { maxActive: 5, cooldown: 20 },
    sabotage: { range: 5, towerSeconds: 8, gateSeconds: 6, siegeSeconds: 6, cooldown: 25 },
    smokeBomb: { seconds: 8, revealRadius: 3, cooldown: 75 },
    plantCharge: { coreRange: 6, channel: 2.5, fuse: 5, coreDamage: 900 },
  },
} as const;

/** Hero AI (TECH_PLAN §7.3). */
export const HERO_AI = {
  /** HoldPosition: stay within this of the anchor (m). */
  anchorRadius: 6,
  /** Fight enemies within this of the hero (m). */
  fightRadius: 15,
  /** Retreat below / until above this HP fraction. */
  retreatBelow: 0.25,
  retreatUntil: 0.6,
  /** Q/E need this many enemies in the ability area (or one enemy hero). */
  abilityMinEnemies: 2,
  /** Re-plan the A* path every this many ticks. */
  repathTicks: 20,
  /** Ranged classes keep this fraction of their range to the target. */
  rangedKeepFraction: 0.7,
  /** Archer AI bow charge (s). */
  bowCharge: 1,
  /** A path node counts as reached within this (m). */
  nodeReach: 0.6,
  /** Ranges at which ranged AI heroes open fire (m). */
  rangedRange: { archer: 30, mage: 25 },
} as const;
