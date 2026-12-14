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
 * Pontooner (DECISIONS 2026-12-11, revised 2026-12-14): a pontooner that stands within `reach` of
 * the moat (idle, or walking into the water on its path) is used up and lays a pontoon bridge
 * `lanes` cells wide across the moat. An idle pontooner walks by itself to the nearest moat
 * crossing within `seekRange`. The bridge is a drivable road: every unit, siege machines and the
 * troll included, may cross it. It stands until DEF destroys it.
 */
export const PONTOON = {
  /** Distance (m) from a moat cell at which the pontooner deploys. */
  reach: 3,
  /** An idle pontooner walks to a crossing within this distance (m). */
  seekRange: 40,
  /** Crossings tried in order of distance before the pontooner gives up for now. */
  seekTries: 8,
  /** Ticks between two seek attempts of the same idle pontooner. */
  seekCooldownTicks: 10,
  /** Bridge width in cells (odd). */
  lanes: 3,
  /** Hit points of the bridge (very high: it is a road, DEF must work hard to cut it). */
  hp: 4000,
  /** Most bridges one side may have at once. */
  maxActive: 3,
} as const;
