/** Global match and limit values (TECH_PLAN §6.1). */
export const GLOBAL = {
  prepSeconds: 45,
  countdownSeconds: 3,
  battleSeconds: 180,
  overtimeSeconds: 30,
  roundEndSeconds: 6,
  /** OVERTIME starts if core HP < this fraction of maxHp at BATTLE 0:00. */
  overtimeCoreThreshold: 0.25,
  maxRounds: 5,
  winLead: 2,
  /** Global ATT wave send cooldown (s). */
  waveSendCooldown: 8,
  maxWaveSize: 24,
  /** Max live ATT population (troll counts 5, siege machines 3). */
  maxAttackerPop: 140,
  maxDefenderGuards: 40,
  /** Redirected / cancelled waves stop for this long (s). */
  redirectDelay: 3,
  heroToggleCooldown: 3,
  heroExitDelay: 1.5,
  respawnBase: 12,
  respawnPerDeath: 2,
  respawnMax: 20,
  disconnectGrace: 30,
} as const;
