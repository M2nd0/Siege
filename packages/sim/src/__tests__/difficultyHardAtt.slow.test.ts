import { describe, expect, it } from 'vitest';
import { runHeadless } from '../index';

/**
 * P5-4 difficulty sanity (slow, ~5 min since U4; 20 rounds (was 50)): Hard ATT beats Easy DEF in ≥ 80 % of 20 rounds.
 * Split from the Hard DEF half so that vitest runs both in parallel.
 */
describe('difficulty sanity: Hard ATT vs Easy DEF (P5-4, slow)', () => {
  it('Hard ATT wins ≥ 80 % of 20 rounds', () => {
    let wins = 0;
    for (let s = 1; s <= 20; s++) {
      const r = runHeadless({
        seed: 1000 + s,
        levels: { 0: 'hard', 1: 'easy' },
        firstAttacker: 0,
        maxRounds: 1,
      });
      if (r.rounds[0]!.winner === 0) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(16);
  }, 900_000);
});
