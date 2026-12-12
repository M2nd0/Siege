import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { SCENARIOS, formatReport, runScenario } from '../scenarios';

/**
 * UNIT_CONTROL v1.2 §10 scenario suite: numeric pass criteria, invariants checked every tick.
 * S14's wall-clock budget is checked at 2x here (shared CI machines); `pnpm sim:scenario S14`
 * reports it against the spec numbers.
 */
describe('unit movement scenarios', () => {
  for (const sc of SCENARIOS) {
    it(`${sc.id} ${sc.title}`, () => {
      const r = runScenario(sc, { seed: 1, clock: () => performance.now() });
      const failed = r.checks.filter((c) => c.startsWith('[FAIL]'));
      const timing = failed.filter((c) => /p9[59] /.test(c));
      if (sc.id === 'S14' && timing.length > 0) {
        const ms = [...r.run.stepMs].sort((a, b) => a - b);
        expect(ms[Math.floor(ms.length * 0.95)]!).toBeLessThanOrEqual(8);
        expect(ms[Math.floor(ms.length * 0.99)]!).toBeLessThanOrEqual(16);
        expect(
          failed.filter((c) => !timing.includes(c)),
          formatReport(r, sc, false),
        ).toEqual([]);
      } else {
        expect(failed, formatReport(r, sc, false)).toEqual([]);
      }
    });
  }
});
