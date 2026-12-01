/** Ranked play, ELO, leagues and nicknames (TECH_PLAN §9.4, §10). */
export const RANKED = {
  /** Elo K factor and the rating everybody starts with. */
  eloK: 32,
  startElo: 1000,
  /** `window = min(base + step × floor(wait / stepSeconds), max)` per player (§9.4). */
  windowBase: 100,
  windowStep: 50,
  windowStepSeconds: 5,
  windowMax: 400,
  /** Matching loop interval (ms) and the wait after which a bot is offered (s). */
  matchmakerTickMs: 1000,
  offerBotSeconds: 30,
  /** Ranked games needed to appear on a leaderboard, and its size. */
  minLeaderboardGames: 5,
  leaderboardSize: 100,
  /** A ranked match waits this long for both players to connect (s). */
  matchConnectSeconds: 60,
  /** Persisting a result: attempts and delay between them (ms, §9.2). */
  persistAttempts: 3,
  persistBackoffMs: 2000,
  /** League lower bounds (§10.2), ascending. */
  leagues: [
    { name: 'iron', min: -Infinity },
    { name: 'bronze', min: 900 },
    { name: 'silver', min: 1100 },
    { name: 'gold', min: 1300 },
    { name: 'diamond', min: 1500 },
    { name: 'master', min: 1700 },
  ],
  nickname: { min: 3, max: 16, pattern: '^[A-Za-z0-9_]+$' },
} as const;
