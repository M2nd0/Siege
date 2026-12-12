import { describe, expect, it } from 'vitest';
import { NetLink } from '../local/netSim';

describe('simulated network (TECH_PLAN §11.2)', () => {
  it('delays by half the round trip plus jitter and keeps order through losses', () => {
    const seq = [0.5, 0.9, 0.0, 0.2, 0.99, 0.5];
    let i = 0;
    const link = new NetLink(
      { latency: 120, jitter: 30, loss: 0.02 },
      () => undefined,
      () => seq[i++ % seq.length]!,
      () => 0,
    );
    // 1st: 60 + 15, no loss (0.9 ≥ 0.02).
    expect(link.deliveryTime(0)).toBeCloseTo(75);
    // 2nd: 60 + 0 = 60, not lost (0.2 ≥ 0.02), but never before the previous one.
    expect(link.deliveryTime(0)).toBeCloseTo(75);
    // 3rd: 60 + 29.7, then 0.5 ≥ 0.02 → 89.7.
    expect(link.deliveryTime(0)).toBeCloseTo(89.7);
  });

  it('a lost message arrives one round trip later', () => {
    const seq = [0, 0];
    let i = 0;
    const link = new NetLink(
      { latency: 100, jitter: 0, loss: 0.5 },
      () => undefined,
      () => seq[i++]!,
      () => 0,
    );
    expect(link.deliveryTime(0)).toBe(150);
  });
});
