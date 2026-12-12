import type {
  BotLevel,
  BotLevelParams,
  Command,
  CommandResult,
  HeroClass,
  PlayerIdx,
  PlayerView,
  Rng,
} from '@siege/shared';

/** What a bot brain gets each think (TECH_PLAN §12.1). */
export interface BotContext {
  level: BotLevel;
  P: BotLevelParams;
  player: PlayerIdx;
  rng: Rng;
  /** Current view: own resources and units. */
  cur: PlayerView;
  /** View from `reactionDelay` ago: what the commander has "noticed" about the enemy. */
  seen: PlayerView;
  tick: number;
  /** ATT plan rally point for the own hero (null = default objective). */
  rally: { x: number; z: number } | null;
  /** Hero goal that overrides the normal objective (raid response / raid), null = none. */
  heroGoal: { x: number; z: number } | null;
}

/** One brain proposes at most one commander command per call. */
export interface Brain {
  next(ctx: BotContext): Command | null;
  onResult(cmd: Command, res: CommandResult): void;
}

export interface BotOptions {
  seed?: number;
  /** Forces the hero class every round (balance batch: random hero picks). */
  heroClass?: HeroClass;
}
