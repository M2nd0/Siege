import { GLOBAL, type BotLevel, type HeroClass, type PlayerIdx, type RouteId } from '@siege/shared';
import { secondsToTicks } from '../time';
import { createMatch, type Match, type MatchResult, type RoundResult } from '../match/match';
import type { SimEvent } from '../world/events';
import { createBotFactory } from './bot';

/** Headless bot-vs-bot runs (TECH_PLAN §15.2, §15.3, P5-4). */
export interface HeadlessOptions {
  seed: number;
  /** Difficulty per player. */
  levels: Record<PlayerIdx, BotLevel>;
  firstAttacker?: PlayerIdx;
  /** Forced hero class per player (balance batch). */
  heroClass?: Partial<Record<PlayerIdx, HeroClass>>;
  /** Stop after this many rounds (default: run to MATCH_END). */
  maxRounds?: number;
  onEvent?: (ev: SimEvent, match: Match) => void;
  onTick?: (match: Match) => void;
}

export interface RoundSummary extends RoundResult {
  /** Routes of the waves the attacker sent this round. */
  routes: RouteId[];
  heroes: [HeroClass | null, HeroClass | null];
}

export interface HeadlessResult {
  match: Match;
  result: MatchResult | null;
  rounds: RoundSummary[];
  ticks: number;
}

export function runHeadless(o: HeadlessOptions): HeadlessResult {
  const match = createMatch({
    seed: o.seed,
    firstAttacker: o.firstAttacker,
    botFactory: createBotFactory(o.seed, o.heroClass),
  });
  match.setControlledByBot(0, o.levels[0]);
  match.setControlledByBot(1, o.levels[1]);
  match.start();
  const rounds: RoundSummary[] = [];
  let routes: RouteId[] = [];
  let ticks = 0;
  const maxRounds = o.maxRounds ?? Infinity;
  // Hard cap: 5 rounds of every phase at full length, plus slack.
  const G = GLOBAL;
  const roundSeconds =
    G.prepSeconds +
    G.countdownSeconds +
    G.battleSeconds +
    G.breachBonusSeconds +
    G.overtimeSeconds +
    G.roundEndSeconds;
  const cap = G.maxRounds * secondsToTicks(roundSeconds) + 1000;
  while (match.phase !== 'MATCH_END' && ticks < cap) {
    match.step();
    ticks++;
    o.onTick?.(match);
    for (const ev of match.drainEvents()) {
      o.onEvent?.(ev, match);
      if (ev.t === 'wave_sent') routes.push(ev.route);
      else if (ev.t === 'round_end') {
        const r = match.rounds[match.rounds.length - 1]!;
        rounds.push({ ...r, routes, heroes: [match.heroPick[0], match.heroPick[1]] });
        routes = [];
      }
    }
    if (rounds.length >= maxRounds) break;
  }
  return { match, result: match.result, rounds, ticks };
}
