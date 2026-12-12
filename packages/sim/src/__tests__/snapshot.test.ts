import { describe, expect, it } from 'vitest';
import {
  SnapshotBuilder,
  applyFogDelta,
  decodeSnapshot,
  encodeSnapshot,
  unsnapEntity,
} from '@siege/shared';
import { createMatch } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { setPhase } from './helpers';

describe('snapshots of a real match view (TECH_PLAN §8.3)', () => {
  it('round-trips a PlayerView with ~200 entities within 10 KB', () => {
    const m = createMatch({ seed: 8, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    for (let i = 0; i < 120; i++)
      spawnUnit(m.world, 'swordsman', 'ATT', 150 + (i % 12) * 2, 200 + Math.floor(i / 12) * 2);
    for (let i = 0; i < 30; i++)
      spawnUnit(m.world, 'footman', 'DEF', 100 + (i % 6) * 2, 115 + Math.floor(i / 6) * 2);
    for (let i = 0; i < 4; i++) m.step();
    const view = m.viewFor(0);
    const b = new SnapshotBuilder();
    const first = encodeSnapshot(b.build(view));
    m.step();
    const next = b.build(m.viewFor(0));
    const bytes = encodeSnapshot(next);
    const back = decodeSnapshot(bytes);
    expect(back).toEqual(next);
    console.log(
      `snapshot: ${view.entities.length} entities, first ${first.length} B, next ${bytes.length} B`,
    );
    expect(view.entities.length).toBeGreaterThan(150);
    expect(first.length).toBeLessThanOrEqual(10 * 1024);
    expect(bytes.length).toBeLessThanOrEqual(10 * 1024);
    const grid = new Uint8Array(view.fog.length);
    applyFogDelta(grid, decodeSnapshot(first).fogDelta);
    expect(grid).toEqual(view.fog);
    const core = back.entities.find((e) => e.id === m.world.coreId)!;
    expect(unsnapEntity(core).type).toBe('core');
  });
});
