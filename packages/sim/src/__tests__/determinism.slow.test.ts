import { describe, expect, it } from 'vitest';
import { runHeadless, stateHash } from '../index';

/** Slow: `pnpm test:slow` only. */
/**
 * Bots roll dice too (hero picks, the Hard DEF hero raid, wave choice): all of it comes from
 * the seeded bot RNG, so the same seed gives the same round, tick for tick.
 */
describe('seeded bots', () => {
  const run = (seed: number) => {
    const r = runHeadless({
      seed,
      levels: { 0: 'hard', 1: 'hard' },
      firstAttacker: 0,
      maxRounds: 1,
    });
    return { hash: stateHash(r.match.world), ticks: r.ticks, rounds: r.rounds };
  };

  it('a Hard vs Hard round with the same seed ends in the same state hash', () => {
    const a = run(7);
    const b = run(7);
    expect(b.hash).toBe(a.hash);
    expect(b.ticks).toBe(a.ticks);
    expect(JSON.stringify(b.rounds)).toBe(JSON.stringify(a.rounds));
  }, 120_000);

  it('another seed plays another round', () => {
    expect(run(8).hash).not.toBe(run(7).hash);
  }, 120_000);
});
