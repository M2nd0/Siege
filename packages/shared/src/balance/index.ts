/**
 * Balance config (TECH_PLAN §6). Every tunable gameplay number lives under this folder.
 * Populated in P2-1; P0 only fixes the simulation tick (TECH_PLAN §4).
 */
export const SIM = {
  /** Fixed simulation step in seconds (20 Hz). */
  TICK_DT: 0.05,
  /** Hero movement substep rate in Hz (TECH_PLAN §7.1). */
  HERO_SUBSTEP_HZ: 60,
} as const;
