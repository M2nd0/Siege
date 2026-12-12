import { describe, expect, it } from 'vitest';
import type { EntityId, ViewEntity } from '@siege/shared';
import { InterpolationBuffer, lerpAngle } from '../net/interp';

const ent = (id: number, x: number, yaw = 0): ViewEntity => ({
  id: id as EntityId,
  kind: 'Unit',
  type: 'swordsman',
  side: 'ATT',
  x,
  y: 0,
  z: 10,
  yaw,
  hp: 100,
  maxHp: 100,
  layer: 0,
  state: 1,
  flags: 0,
});

describe('interpolation buffer (TECH_PLAN §8.4)', () => {
  it('renders 100 ms behind the newest snapshot, linearly', () => {
    const b = new InterpolationBuffer(50, 100, 150);
    // A unit moving 1 m per 50 ms tick, snapshots arriving exactly on time.
    for (let tick = 0; tick <= 10; tick++) b.push(tick, [ent(1, tick)], 1000 + tick * 50);
    // At the arrival of tick 10, render time = tick 8.
    expect(b.sample(1500)[0]!.x).toBeCloseTo(8);
    expect(b.sample(1525)[0]!.x).toBeCloseTo(8.5);
  });

  it('absorbs jitter: positions stay monotonic without jumps', () => {
    const b = new InterpolationBuffer(50, 100, 150);
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 30;
    const arrivals: [number, number][] = [];
    for (let tick = 0; tick < 200; tick++) arrivals.push([tick, 1000 + 60 + tick * 50 + rnd()]);
    let last = -Infinity;
    let maxStep = 0;
    let ai = 0;
    for (let now = 1000; now < 1000 + 200 * 50; now += 16) {
      while (ai < arrivals.length && arrivals[ai]![1] <= now) {
        b.push(arrivals[ai]![0], [ent(1, arrivals[ai]![0])], arrivals[ai]![1]);
        ai++;
      }
      const s = b.sample(now)[0];
      if (!s) continue;
      if (last > -Infinity) maxStep = Math.max(maxStep, Math.abs(s.x - last));
      expect(s.x).toBeGreaterThanOrEqual(last - 1e-9);
      last = s.x;
    }
    // 1 m per 50 ms = 0.32 m per 16 ms frame; no frame may teleport far beyond that.
    expect(maxStep).toBeLessThan(0.8);
  });

  it('extrapolates at most 150 ms when snapshots stop', () => {
    const b = new InterpolationBuffer(50, 100, 150);
    for (let tick = 0; tick <= 4; tick++) b.push(tick, [ent(1, tick)], tick * 50);
    // Newest frame at t = 200 (x = 4); render time = now − 100.
    expect(b.sample(400)[0]!.x).toBeCloseTo(4 + 100 / 50);
    expect(b.sample(2000)[0]!.x).toBeCloseTo(4 + 150 / 50);
  });

  it('drops entities missing from the newest snapshot and ignores stale ticks', () => {
    const b = new InterpolationBuffer(50, 100, 150);
    b.push(0, [ent(1, 0), ent(2, 0)], 0);
    b.push(1, [ent(1, 1)], 50);
    b.push(1, [ent(1, 99)], 60);
    expect(b.sample(200).map((s) => s.e.id)).toEqual([1]);
    expect(b.newest!.entities.get(1)!.x).toBe(1);
  });

  it('yaw takes the shortest arc', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0.1, -0.1, 0.5)).toBeCloseTo(0);
  });
});
