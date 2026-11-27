/**
 * Balance config (TECH_PLAN §6). Every tunable gameplay number lives under this folder.
 * P1 adds navigation, combat, unit and structure stats; P2-1 completes the remaining tables.
 */
export * from './nav';
export * from './combat';
export * from './units';
export * from './structures';

export const SIM = {
  /** Fixed simulation step in seconds (20 Hz). */
  TICK_DT: 0.05,
  /** Hero movement substep rate in Hz (TECH_PLAN §7.1). */
  HERO_SUBSTEP_HZ: 60,
} as const;
