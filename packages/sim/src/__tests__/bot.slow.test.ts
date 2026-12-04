import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { runHeadless } from '../index';

/** Slow bot matches: `pnpm test:slow` only (excluded from `pnpm check`, see vitest.config.ts). */
describe('BotPlayer (TECH_PLAN §12.1–12.3, P5-1)', () => {
  it('is deterministic for a seed', () => {
    const a = runHeadless({ seed: 5, levels: { 0: 'hard', 1: 'medium' }, maxRounds: 1 });
    const b = runHeadless({ seed: 5, levels: { 0: 'hard', 1: 'medium' }, maxRounds: 1 });
    expect(a.rounds).toEqual(b.rounds);
    expect(a.ticks).toBe(b.ticks);
  }, 240_000);
});

describe('headless match runner (TECH_PLAN §15.2, P5-2)', () => {
  it('Hard vs Hard runs to MATCH_END in < 240 s of wall time', () => {
    const t0 = performance.now();
    const res = runHeadless({ seed: 42, levels: { 0: 'hard', 1: 'hard' }, firstAttacker: 0 });
    const ms = performance.now() - t0;
    expect(res.match.phase).toBe('MATCH_END');
    expect(res.result).not.toBeNull();
    // winLead 2: a 2–0 match legitimately ends after two rounds.
    expect(res.rounds.length).toBeGreaterThanOrEqual(2);
    expect(ms).toBeLessThan(240_000);
  }, 300_000);
});
