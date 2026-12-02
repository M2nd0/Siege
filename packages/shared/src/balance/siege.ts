/** Attacker special mechanics: waves, ladders, siege towers, tunnel (TECH_PLAN §5.6, §5.7). */
export const WAVES = {
  templateSlots: 6,
  /** Banner shows while the leader is within this many seconds of DEF-visible cells. */
  bannerLeadSeconds: 5,
  /** Sampling step along the leader's remaining path for the banner rule (m). */
  bannerSampleStep: 0.25,
  /** Spread of units spawned in the deploy zone around the staging point (m). */
  stagingSpread: 6,
  /** Waves use ladders / ramps within this distance of a unit at its route end (m). */
  climbSearchRadius: 40,
} as const;

export const LADDER = {
  placeSeconds: 4,
  /** The bearer places the ladder once within this distance of its spot (m). */
  standTolerance: 1,
  /** Units per second that may start climbing. */
  throughput: 1,
  /** A bearer's move order within this distance (m) of an outer wall segment builds a ladder. */
  orderSnapDist: 4,
} as const;

export const SIEGE_TOWER = {
  /** Ramp throughput (units per second). */
  rampThroughput: 2,
  /** Damage to units on a ladder or ramp when it is destroyed. */
  fallDamage: 30,
  /** Ramp entry point behind the tower, from the tower centre (m). */
  rampEntryOffset: 3.2,
  /** Docked when within this distance of the dock point (m). */
  dockTolerance: 0.8,
  /** Gap between the tower body and the moat edge when docked (m). */
  dockGap: 0.2,
} as const;

export const TUNNEL = {
  /** Metres per second per live sapper underground (max `maxSappers` count). */
  digSpeed: 1.1,
  maxSappers: 2,
  /** A move order within this distance (m) of the tunnel entrance sends the unit underground. */
  orderSnapDist: 8,
  /** Ordered units enter the tunnel within this distance (m) of the entrance. */
  entryRadius: 2.5,
  /** Speed multiplier through an open tunnel. */
  openSpeedMult: 0.8,
  /** DEF hero Thief/Mage detection radius (m). The listening post radius is its `listenRadius`. */
  heroDetectRadius: 12,
  /** Y of units drawn underground (presentation only). */
  undergroundY: -3,
} as const;

export const UNIT_RULES = {
  shieldbearer: { auraRadius: 4, rangedReduction: 0.3 },
  /**
   * `gateSearchRadius`: a gate counts as reachable for a ram when an A* path through open
   * cells to it is at most this long (m); otherwise the ram breaks walls (DECISIONS P2).
   */
  ram: { knockRadius: 2, knockMeters: 2, gateSearchRadius: 60 },
  troll: { knockMeters: 3 },
  sniper: { stealthAfterNoFire: 3 },
} as const;
