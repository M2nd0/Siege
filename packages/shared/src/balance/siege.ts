/** Attacker special mechanics: waves, tunnel (TECH_PLAN §5.6, §5.7). */
export const WAVES = {
  templateSlots: 6,
  /** Banner shows while the leader is within this many seconds of DEF-visible cells. */
  bannerLeadSeconds: 5,
  /** Sampling step along the leader's remaining path for the banner rule (m). */
  bannerSampleStep: 0.25,
  /** Spread of units spawned in the deploy zone around the staging point (m). */
  stagingSpread: 6,
  /** Waves look for stairs within this distance of a unit at its route end (m). */
  climbSearchRadius: 40,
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

/**
 * Pontooner (2026-12-11): a pontooner standing within `reach` of the moat (idle, or ordered to
 * move into the water) is used up and lays a pontoon bridge `lanes` cells wide across the moat
 * in front of it. While it stands the moat cells under it are ordinary ground. It stays until DEF
 * destroys it, but only light units may cross: a siege machine or the troll (any unit that is
 * not infantry-sized) that drives onto it sinks it, and everyone on it drowns.
 */
export const PONTOON = {
  /** Distance (m) from a moat cell at which the pontooner deploys. */
  reach: 2.5,
  /** Bridge width in cells (odd). */
  lanes: 3,
  /** Hit points of the bridge. */
  hp: 600,
  /** Most bridges one side may have at once. */
  maxActive: 3,
} as const;
