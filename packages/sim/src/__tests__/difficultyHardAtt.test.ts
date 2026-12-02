import { describe, expect, it } from 'vitest';
import { runHeadless } from '../index';

/**
 * P5-4 difficulty sanity (slow, ~1 min): Hard ATT beats Easy DEF in ≥ 80 % of 50 rounds.
 * Split from the Hard DEF half so that vitest runs both in parallel.
 */
describe('difficulty sanity: Hard ATT vs Easy DEF (P5-4, slow)', () => {
  // re-enable in C3-3
  it.skip('Hard ATT wins ≥ 80 % of 50 rounds', () => {
    let wins = 0;
    for (let s = 1; s <= 50; s++) {
      const r = runHeadless({
        seed: 1000 + s,
        levels: { 0: 'hard', 1: 'easy' },
        firstAttacker: 0,
        maxRounds: 1,
      });
      if (r.rounds[0]!.winner === 0) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(40);
  }, 600_000);
});
