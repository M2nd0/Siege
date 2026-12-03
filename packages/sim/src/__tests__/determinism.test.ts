import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runHeadless, stateHash } from '../index';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.includes('__tests__')) out.push(p);
  }
  return out;
}

/**
 * UNIT_CONTROL v1.2 ground rule 3: no `Math.random`, wall clock or other hidden entropy in
 * the simulation, the bot or the shared balance/logic code. Every random choice goes through
 * the seeded `Rng` (`world.rng`, the bot's `ctx.rng`, `createRng`).
 */
describe('determinism audit', () => {
  const roots = [join(__dirname, '..'), join(__dirname, '../../../shared/src')];
  const files = roots.flatMap((r) => walk(r));
  const banned: [RegExp, string][] = [
    [/Math\.random\s*\(/, 'Math.random'],
    [/\bDate\.now\s*\(/, 'Date.now'],
    [/new Date\s*\(/, 'new Date'],
    [/\bperformance\.now\s*\(/, 'performance.now'],
    [/crypto\.getRandomValues|crypto\.randomUUID|randomBytes/, 'crypto entropy'],
  ];

  it('scans the sim and shared sources', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  for (const [re, name] of banned) {
    it(`has no ${name}`, () => {
      const hits = files.filter((f) => {
        const text = readFileSync(f, 'utf8')
          .split('\n')
          .filter((l) => !l.trim().startsWith('*') && !l.trim().startsWith('//'))
          .join('\n');
        return re.test(text);
      });
      expect(hits).toEqual([]);
    });
  }
});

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
