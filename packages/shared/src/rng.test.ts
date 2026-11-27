import { describe, expect, it } from 'vitest';
import { createRng } from './rng';

describe('rng (mulberry32)', () => {
  it('same seed produces the same sequence', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 1000 }, () => a.next());
    const seqB = Array.from({ length: 1000 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('different seeds produce different sequences', () => {
    const a = createRng(1);
    const b = createRng(2);
    expect(Array.from({ length: 10 }, () => a.next())).not.toEqual(
      Array.from({ length: 10 }, () => b.next()),
    );
  });

  it('matches reference mulberry32 values for seed 42', () => {
    const r = createRng(42);
    // Reference values from the canonical mulberry32 implementation.
    expect(r.next()).toBeCloseTo(0.6011037519201636, 15);
    expect(r.next()).toBeCloseTo(0.44829055899754167, 15);
    expect(r.next()).toBeCloseTo(0.8524657934904099, 15);
  });

  it('values stay in [0,1) and int() is inclusive', () => {
    const r = createRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 10000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      seen.add(r.int(1, 6));
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('state save/restore reproduces the sequence', () => {
    const r = createRng(123);
    r.next();
    const saved = r.getState();
    const after = [r.next(), r.next(), r.next()];
    r.setState(saved);
    expect([r.next(), r.next(), r.next()]).toEqual(after);
  });
});
