import { describe, expect, it } from 'vitest';
import { runHeadless } from '../index';

/** P5-4 difficulty sanity (slow, ~5 min since U4; 20 rounds (was 50)): Hard DEF beats Easy ATT in ≥ 80 % of 20 rounds. */
describe('difficulty sanity: Hard DEF vs Easy ATT (P5-4, slow)', () => {
  it('Hard DEF wins ≥ 80 % of 20 rounds', () => {
    let wins = 0;
    for (let s = 1; s <= 20; s++) {
      const r = runHeadless({
        seed: 1000 + s,
        levels: { 0: 'easy', 1: 'hard' },
        firstAttacker: 0,
        maxRounds: 1,
      });
      if (r.rounds[0]!.winner === 1) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(16);
  }, 900_000);
});
