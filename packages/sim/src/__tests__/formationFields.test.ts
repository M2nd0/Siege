import { describe, expect, it } from 'vitest';
import { createMatch } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { setPhase } from './helpers';

describe('formation order of a big group', () => {
  it('shares goal fields between neighbouring slots, so nobody waits seconds for a field', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const w = m.world;
    const us = [];
    for (let i = 0; i < 40; i++) {
      us.push(
        spawnUnit(
          w,
          i % 4 === 0 ? 'archer' : 'swordsman',
          'ATT',
          215 + (i % 8) * 1.2,
          120 + Math.floor(i / 8) * 1.2,
        ),
      );
    }
    const res = m.applyCommand(0, {
      t: 'order',
      unitIds: us.map((u) => u.id) as never,
      kind: 'move',
      point: { x: 170, z: 128 },
      formation: { p0: { x: 170, z: 110 }, p1: { x: 170, z: 146 }, preset: 'line' },
    } as never);
    expect(res.ok).toBe(true);
    for (let k = 0; k < 20 * 25; k++) m.step();
    // One field per unit built for seconds (78 ticks wait); shared fields are ready within ~1 s.
    expect(w.goalFields.stats.maxPathWaitTicks).toBeLessThanOrEqual(20);
    expect(w.goalFields.size).toBeLessThanOrEqual(12);
    expect(us.filter((u) => u.move.mode === 'idle').length).toBe(us.length);
    for (const u of us) expect(Math.hypot(u.pos.x - 170, u.pos.z - 128)).toBeLessThan(30);
  });
});
