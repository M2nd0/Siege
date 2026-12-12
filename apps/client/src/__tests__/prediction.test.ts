import { HERO, HeroButton, type HeroInput } from '@siege/shared';
import { newHeroBody, stepHeroBody, type HeroEnv } from '@siege/sim';
import { describe, expect, it } from 'vitest';
import { HeroPredictor, predictParams } from '../hero/prediction';

const flat: HeroEnv = {
  size: 256,
  wallWalkHeight: 8,
  terrainHeight: () => 0,
  wallWalkAt: () => false,
  boxes: () => [],
  blockers: () => [],
  linksAt: () => [],
  speedMult: () => 1,
};

function inputs(n: number, from = 1): HeroInput[] {
  return Array.from({ length: n }, (_, i) => ({
    seq: from + i,
    dt: HERO.inputDt,
    moveX: i % 40 < 20 ? 0.3 : -0.3,
    moveZ: 1,
    yaw: 0.4 + i * 0.002,
    pitch: 0,
    buttons: i === 30 ? HeroButton.JUMP : 0,
  }));
}

/** The server: same controller, same parameters, authoritative state after `k` inputs. */
function server(ins: HeroInput[]) {
  const b = newHeroBody(100, 0, 100, 0);
  for (const i of ins) stepHeroBody(flat, b, i, predictParams('knight', 'DEF', i.buttons, false));
  return b;
}

describe('hero prediction (P8-2)', () => {
  it('replay after a correction converges to the server position', () => {
    const ins = inputs(60);
    const p = new HeroPredictor(flat, 'knight', 'DEF', { x: 100, y: 0, z: 100, yaw: 0 });
    for (const i of ins) p.apply(i);
    // The server has processed 40 inputs; the snapshot also carries a different position
    // (a 1 m disagreement, e.g. a knockback the client did not predict).
    const s = server(ins.slice(0, 40));
    p.reconcile({ x: s.x + 1, y: s.y, z: s.z, vy: s.vy, layer: 0, stunned: false }, 40);
    expect(p.pendingCount).toBe(20);
    const end = server(ins);
    // 20 replayed frames after the corrected state land at the server's end state, shifted by
    // the same 1 m offset.
    expect(p.body.x).toBeCloseTo(end.x + 1, 4);
    expect(p.body.z).toBeCloseTo(end.z, 4);
  });

  it('matches the server exactly when there is no disagreement', () => {
    const ins = inputs(90);
    const p = new HeroPredictor(flat, 'knight', 'DEF', { x: 100, y: 0, z: 100, yaw: 0 });
    for (const i of ins) p.apply(i);
    const s = server(ins.slice(0, 50));
    const err = p.reconcile({ x: s.x, y: s.y, z: s.z, vy: s.vy, layer: 0, stunned: false }, 50);
    expect(err).toBeLessThan(1e-6);
    const end = server(ins);
    expect(p.body.x).toBeCloseTo(end.x, 6);
    expect(p.body.y).toBeCloseTo(end.y, 6);
    expect(p.body.z).toBeCloseTo(end.z, 6);
  });

  it('smooths small corrections and snaps large ones', () => {
    const ins = inputs(10);
    const p = new HeroPredictor(flat, 'knight', 'DEF', { x: 100, y: 0, z: 100, yaw: 0 });
    for (const i of ins) p.apply(i);
    const s = server(ins);
    p.reconcile({ x: s.x + 1, y: s.y, z: s.z, vy: 0, layer: 0, stunned: false }, 10);
    // Small error: the shown position still equals the old prediction, then decays.
    expect(p.display().x).toBeCloseTo(s.x, 3);
    p.update(0.05);
    expect(Math.abs(p.display().x - (s.x + 1))).toBeLessThan(1);
    p.update(0.06);
    expect(p.display().x).toBeCloseTo(s.x + 1, 3);
    // Large error: snaps at once.
    p.reconcile({ x: s.x + 5, y: s.y, z: s.z, vy: 0, layer: 0, stunned: false }, 10);
    expect(p.display().x).toBeCloseTo(s.x + 5, 3);
  });
});
