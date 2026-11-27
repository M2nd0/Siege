import { describe, expect, it } from 'vitest';
import { angleDiff, dirFromYaw, lerpAngle, v2dist, v2normalize, wrapAngle, yawOf } from './math';

describe('angle wrap', () => {
  it('wraps into (-PI, PI]', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(2 * Math.PI)).toBeCloseTo(0);
    expect(wrapAngle(-2 * Math.PI - 0.5)).toBeCloseTo(-0.5);
    expect(wrapAngle(Math.PI + 0.1)).toBeCloseTo(-Math.PI + 0.1);
    for (let a = -50; a <= 50; a += 0.37) {
      const w = wrapAngle(a);
      expect(w).toBeGreaterThan(-Math.PI);
      expect(w).toBeLessThanOrEqual(Math.PI);
      expect(Math.cos(w)).toBeCloseTo(Math.cos(a));
      expect(Math.sin(w)).toBeCloseTo(Math.sin(a));
    }
  });

  it('angleDiff takes the shortest arc', () => {
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
    expect(angleDiff(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2);
  });

  it('lerpAngle crosses the seam the short way', () => {
    expect(lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5)).toBeCloseTo(Math.PI);
  });

  it('yaw <-> direction roundtrip', () => {
    for (const yaw of [0, 0.5, -2, 3]) {
      expect(yawOf(dirFromYaw(yaw))).toBeCloseTo(yaw);
    }
  });
});

describe('vec2', () => {
  it('distance and normalize', () => {
    expect(v2dist({ x: 0, z: 0 }, { x: 3, z: 4 })).toBe(5);
    const n = v2normalize({ x: 3, z: 4 });
    expect(n.x).toBeCloseTo(0.6);
    expect(n.z).toBeCloseTo(0.8);
    expect(v2normalize({ x: 0, z: 0 })).toEqual({ x: 0, z: 0 });
  });
});
