import type { SizeClass, UnitType } from '../entityTypes';

/** Per-size-class movement physics (UNIT_CONTROL v1.2 §1). */
export interface MovePhysics {
  /** m/s² while speeding up. */
  accel: number;
  /** m/s² while slowing down (also used to brake before the goal). */
  decel: number;
  /** Max turn speed (rad/s). */
  turnRate: number;
  /** Heavier units push lighter ones (≈ radius², infantry = 1). */
  mass: number;
  /** A moving unit pushes idle units of lower-or-equal priority. */
  pushPriority: number;
}

/**
 * Unit movement tuning (UNIT_CONTROL v1.2 §2). Starting defaults; every number of the
 * goal-field movement, steering, pushing, spreading and stuck handling lives here.
 */
export const MOVEMENT = {
  physics: {
    infantry: { accel: 30, decel: 45, turnRate: 12, mass: 1, pushPriority: 1 },
    troll: { accel: 14, decel: 24, turnRate: 6, mass: 7, pushPriority: 3 },
    ram: { accel: 8, decel: 14, turnRate: 3, mass: 13, pushPriority: 4 },
    catapult: { accel: 8, decel: 14, turnRate: 3, mass: 16, pushPriority: 4 },
    siegeTower: { accel: 5, decel: 10, turnRate: 2, mass: 31, pushPriority: 5 },
    hero: { accel: 30, decel: 45, turnRate: 12, mass: 2, pushPriority: 2 },
  } satisfies Record<SizeClass, MovePhysics>,

  /** M1: cells the goal-field builder may expand per tick (all fields together). */
  pathBudgetCells: 30000,
  /** Goal fields kept in the cache (least recently used are dropped). */
  fieldCacheMax: 24,
  /** A field that was not read for this many ticks is not rebuilt after a passability change. */
  fieldIdleTicks: 400,
  /** M1: ticks a unit without a field yet keeps heading straight for its goal before it waits. */
  noFieldStraightTicks: 10,
  /** M9: a changed passability version restarts field builds at most this often (ticks). */
  rebuildMinTicks: 3,
  /** M2: cells followed along the field when looking for the farthest visible aim point. */
  lookaheadCells: 5,
  /** M2: sampling step (m) of the line-of-sight test between unit and aim point. */
  losStep: 0.5,

  /** M5: distance (m) to the slot below which a unit leaves the field and walks straight. */
  slotDirectDist: 5,
  /** A unit is at its slot when closer than this (m). */
  arriveDist: 0.6,
  /** M5: slot hex spacing = 2 × the largest radius of the group × this. */
  slotSpacing: 1.2,
  /** M5: hex rings searched for slots and for a free spot on arrival. */
  slotMaxRings: 14,
  /** M5: radius (m) of the free-spot search when the slot is taken. */
  freeSpotRadius: 6,
  /** M8: a unit stalled this close (m) to its slot ends its order as done, not blocked. */
  closeEnoughDist: 2.5,
  /** A taken slot counts when a stopped unit is closer than this × the radii sum. */
  slotTakenFactor: 0.9,

  /** M2: braking look-ahead for the unit in front (gap in metres beyond touching). */
  followGap: 1.2,
  /** M10: oncoming units within this distance (beyond touching) are steered around. */
  avoidReach: 3,
  /** M10: weight of the lateral steering away from oncoming units. */
  avoidStrength: 2.5,
  /**
   * A walking unit ahead whose velocity along my heading is below this × its speed is crossing
   * my way (not a unit I follow): I pass behind it instead of stopping for it.
   */
  crossingFactor: 0.5,
  /** Weight of the steer behind a crossing unit (relative to the oncoming-lane steer). */
  crossingSteer: 0.8,
  /** Share of my speed I keep at least while a crossing or standing walker is right in front of me. */
  crossingMinSpeed: 0.35,
  /** A walker ahead is followed (its speed taken over) only while it moves my way at least this fast (m/s). */
  followMinSpeed: 0.3,
  /**
   * A slower walker ahead is still followed while it faces my way (cos of the angle above this):
   * a queue or a unit braking at its slot. One facing elsewhere (turning round, crossing) is
   * gone round instead.
   */
  followFacingCos: 0.5,
  /** M10: sideways bias (0 = none) of the collision push between friendly units walking against each other. */
  lanePush: 1,

  /** M4: share of a push taken by the idle unit (0.5 = symmetric), growing with mover mass. */
  pushIdleBase: 0.5,
  pushIdleMassBonus: 0.4,

  /** M8: progress is checked every this many ticks (0.5 s). */
  stuckWindowTicks: 10,
  /** M8: moved distance below this × expected distance is "no progress". */
  stuckMinProgress: 0.25,
  /** M8: failed windows before the sidestep (1.5 s), the temporary-obstacle re-path (2 s) and giving up (2.5 s + one window = 3 s at most). */
  stuckSidestepAt: 3,
  stuckAvoidAt: 4,
  stuckBlockedAt: 5,
  /** M8: a unit that still needs more than this (s, at its turn rate) to face its heading is turning: that window is no failure. Only slow turners (troll, ram, catapult) ever exceed it. */
  stuckTurnGraceSec: 0.3,
  /** M8: sidestep duration and temporary-obstacle duration (ticks). */
  sidestepTicks: 10,
  avoidTicks: 40,
  /** A unit that is stuck (at the sidestep step) passes through standing friendly units for this long (ticks) when it is not in a queue, so it never stays wedged between its own idle units. */
  ghostTicks: 20,
  /**
   * U4 queue recognition: a unit closer than this (m) behind a unit that moves, attacks or
   * passes a link (or is itself queued behind one) is queued, never `blocked`.
   */
  queueFollowDist: 2.5,
  /**
   * Detours: a walking unit looks this far (m) ahead for units that will not give way (Hold
   * Position, attacking, enemies, heavier units standing). It then walks round the whole group
   * of them (units closer than a unit's width count as one group) on its shorter side, to a
   * point this far (m) beyond the group's edge, instead of pressing into it until it is stuck.
   */
  detourLookahead: 2.2,
  detourMargin: 0.6,
  /** Most units looked at when finding the group to walk round. */
  detourMaxUnits: 80,
  /** Ticks a detour is kept before it is worked out again. */
  detourKeepTicks: 15,
} as const;

/** Unit orders (UNIT_CONTROL v1.2 §3): queue, guard and patrol numbers. */
export const ORDERS = {
  /** O1: orders per unit queue (the current one included). */
  maxQueue: 16,
  /** Patrol: points per order (the unit's start point is the first corner). */
  maxPatrolPoints: 8,
  /** Patrol: largest offset (m) a unit keeps from the group centre on every leg. */
  patrolMaxOffset: 6,
  /** Guard: the unit holds a spot this far (m) behind the guarded unit. */
  guardOffset: 3,
  /** Guard: the unit walks again when it is farther than this (m) from its spot. */
  guardFollowDist: 0.6,
  /** Guard: spacing (m) between guards standing abreast / in rows behind the guarded unit. */
  guardSpacing: 1.4,
  /** Guard: ticks between re-targeting the spot (staggered by unit id). */
  guardRepathTicks: 10,
  /** Guard: a guarded unit hit this recently (ticks) makes its guards attack the attacker. */
  guardDefendTicks: 60,
  /** returnFire stance: a unit hit this recently (ticks) may shoot back. */
  returnFireTicks: 60,
  /** Unit ids in a command above this count are range-encoded on the wire (O8). */
  idRangeThreshold: 8,
  /** A unit whose last order ended `blocked` shows the Blocked state this long (ticks). */
  blockedShowTicks: 40,
} as const;

/** Formation roles (UNIT_CONTROL v1.2 §1 class tags), front to back: melee, ranged, siege/support. */
export type UnitRole = 'melee' | 'ranged' | 'siege' | 'support';
export const UNIT_ROLE: Record<UnitType, UnitRole> = {
  swordsman: 'melee',
  shieldbearer: 'melee',
  ladderBearer: 'melee',
  sapper: 'melee',
  troll: 'melee',
  footman: 'melee',
  archer: 'ranged',
  sniper: 'ranged',
  crossbowman: 'ranged',
  ram: 'siege',
  catapult: 'siege',
  siegeTower: 'siege',
  priest: 'support',
};

/** Formations (UNIT_CONTROL v1.2 §4). */
export const FORMATION = {
  /** F1: a drag shorter than this (m) is a plain point order (the client decides; sim guard). */
  minLine: 1,
  /** F3: ranks behind the line when it is too short (rank spacing = slot spacing). */
  maxRanks: 4,
  /** F5 column: units abreast. */
  columnWidth: 2,
  /** Spacing (m) = 2 × the group's largest radius × this. */
  spacing: 1.15,
  /** F7: search radius (cells) for the nearest walkable spot of a blocked slot. */
  snapRadius: 8,
  /**
   * Slots closer than this (m) share one goal field (the first slot's cell) instead of one field
   * each: a field costs a few ticks to build, so 40 own fields left units waiting for seconds
   * (they walk a moment straight, then stand). It must stay below `MOVEMENT.slotDirectDist`, the
   * distance at which a unit leaves the field and walks straight onto its own slot.
   */
  sharedFieldRadius: 4,
} as const;
