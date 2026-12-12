import { describe, expect, it } from 'vitest';
import { createMatch } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { setPhase } from './helpers';
import type { UnitEntity } from '../world/entities';

/** DECISIONS 2026-12-08: walking units go round units that will not give way. */
describe('detour round units that do not give way', () => {
  it('a group walks round a block of Hold Position units without stopping or ending blocked', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const w = m.world;
    const a: UnitEntity[] = [];
    const wall: UnitEntity[] = [];
    for (let i = 0; i < 12; i++)
      a.push(spawnUnit(w, 'swordsman', 'ATT', 225 + (i % 4) * 1.2, 124 + Math.floor(i / 4) * 1.2));
    for (let i = 0; i < 30; i++)
      wall.push(
        spawnUnit(w, 'shieldbearer', 'ATT', 205 + (i % 3) * 1.1, 118 + Math.floor(i / 3) * 1.1),
      );
    const ids = (us: UnitEntity[]) => us.map((u) => u.id) as never;
    expect(m.applyCommand(0, { t: 'order', unitIds: ids(wall), kind: 'hold' } as never).ok).toBe(
      true,
    );
    expect(
      m.applyCommand(0, { t: 'order', unitIds: ids(a), kind: 'move', point: { x: 190, z: 125 } })
        .ok,
    ).toBe(true);
    let last = a.map((u) => ({ x: u.pos.x, z: u.pos.z }));
    let stalls = 0;
    for (let s = 0; s < 40; s++) {
      for (let k = 0; k < 10; k++) m.step();
      stalls += a.filter(
        (u, i) =>
          u.move.mode !== 'idle' && Math.hypot(u.pos.x - last[i]!.x, u.pos.z - last[i]!.z) < 0.3,
      ).length;
      last = a.map((u) => ({ x: u.pos.x, z: u.pos.z }));
    }
    // Before: 57 half-second stalls and units ended `blocked` against the block.
    expect(stalls).toBeLessThanOrEqual(30);
    expect(a.filter((u) => u.move.ended === 'blocked' || u.move.lastBlockedTick > 0).length).toBe(
      0,
    );
    for (const u of a) expect(u.pos.x).toBeLessThan(200);
  });
});
