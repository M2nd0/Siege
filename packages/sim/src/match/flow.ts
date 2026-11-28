import { GLOBAL, otherPlayer, type PlayerIdx } from '@siege/shared';
import type { MatchEndReason } from '../world/events';

/**
 * Attacker of a round (TECH_PLAN §5.11): rounds 1, 3 and 5 have the first attacker, rounds 2
 * and 4 swap.
 */
export function attackerOfRound(firstAttacker: PlayerIdx, round: number): PlayerIdx {
  return round % 2 === 1 ? firstAttacker : otherPlayer(firstAttacker);
}

/** The match is over after this round: a lead of `winLead` or `maxRounds` played. */
export function isMatchOver(score: readonly [number, number], roundsPlayed: number): boolean {
  return Math.abs(score[0] - score[1]) >= GLOBAL.winLead || roundsPlayed >= GLOBAL.maxRounds;
}

/**
 * Match winner (TECH_PLAN §5.11, §18.12): higher score; on a tie the higher total core damage
 * dealt; if that is equal too, P0.
 */
export function decideMatchWinner(
  score: readonly [number, number],
  coreDamage: readonly [number, number],
): { winner: PlayerIdx; reason: MatchEndReason } {
  if (score[0] !== score[1]) {
    const winner: PlayerIdx = score[0] > score[1] ? 0 : 1;
    return {
      winner,
      reason: Math.abs(score[0] - score[1]) >= GLOBAL.winLead ? 'score' : 'rounds',
    };
  }
  if (coreDamage[0] !== coreDamage[1]) {
    return { winner: coreDamage[0] > coreDamage[1] ? 0 : 1, reason: 'tiebreak' };
  }
  return { winner: 0, reason: 'tiebreak' };
}
