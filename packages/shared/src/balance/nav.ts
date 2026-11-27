import type { SizeClass } from '../entityTypes';

/** Navigation and movement tuning (TECH_PLAN §5.3, §5.7). */
export const NAV = {
  /** Speed multipliers while standing on a cell of this terrain. */
  speedMult: { moat: 0.4, forest: 0.75, rubble: 0.7 },
  /** Flow-field / A* cost multipliers per cell. Rubble cost mirrors its speed (1 / 0.7). */
  costMult: { moat: 2.5, forest: 1.3, rubble: 1 / 0.7 },
  /**
   * Cost of a cell blocked by a destructible enemy structure =
   * 1 + (hp / this) × the structure's `breachCostFactor` (STRUCTURE_STATS).
   */
  destructibleHpPerCost: 150,
  /** FF_ATT_CORE recomputes at most once per this many ticks. */
  recomputeMinTicks: 5,
  /** Extra path cost for using a link (stairs/ladder/ramp), on top of its length. */
  linkExtraCost: 1,
  /** Uniform spatial hash cell size for separation (m). */
  separationCellSize: 4,
  /** Collision radii per size class (m). */
  radius: {
    infantry: 0.45,
    troll: 1.2,
    ram: 1.6,
    catapult: 1.8,
    siegeTower: 2.5,
    hero: 0.4,
  } satisfies Record<SizeClass, number>,
  /** Position-relaxation iterations per tick (separation + static collision). */
  separationIterations: 8,
  /** A unit has reached a waypoint / path node when closer than this (m). */
  waypointArriveDist: 1.5,
  /** Path nodes (A*) count as reached when closer than this (m). */
  pathNodeArriveDist: 0.6,
  /** Max lateral offset of a unit from its route polyline (m); the corridor is 8 m wide. */
  routeLateralOffsetMax: 3,
  /** Upper bound on A* node expansions per query. */
  astarMaxExpansions: 60000,
} as const;
