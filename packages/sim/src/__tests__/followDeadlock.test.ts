import { describe, expect, it } from 'vitest';
import { createMatch } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { setPhase } from './helpers';
import type { UnitEntity } from '../world/entities';

/**
 * DECISIONS 2026-12-08: a walker that stands or turns in front of another walker is gone round,
 * not waited for. Before, a catapult following a ram waited while the ram turned round for a
 * new order, and the turned ram then waited for the standing catapult (~1.5 s stop each).
 */
describe('walkers do not wait for each other', () => {
  it('a catapult behind a ram that turns round for a new order keeps going', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const w = m.world;
    const ram = spawnUnit(w, 'ram', 'ATT', 220, 120.6);
    const cat = spawnUnit(w, 'catapult', 'ATT', 220, 117);
    const order = (u: UnitEntity, z: number) =>
      m.applyCommand(0, {
        t: 'order',
        unitIds: [u.id] as never,
        kind: 'move',
        point: { x: 220, z },
      });
    expect(order(ram, 170).ok).toBe(true);
    expect(order(cat, 170).ok).toBe(true);
    for (let k = 0; k < 40; k++) m.step();
    // The ram turns back, the catapult keeps heading north past it.
    expect(order(ram, 100).ok).toBe(true);
    const stopped = { cat: 0, ram: 0 };
    const longest = { cat: 0, ram: 0 };
    for (let k = 0; k < 200; k++) {
      m.step();
      for (const [key, u] of [
        ['cat', cat],
        ['ram', ram],
      ] as const) {
        const still = u.move.mode === 'goal' && Math.hypot(u.vel.x, u.vel.z) < 0.05;
        stopped[key] = still ? stopped[key] + 1 : 0;
        longest[key] = Math.max(longest[key], stopped[key]);
      }
    }
    // A 180° turn on the spot at the ram's turn rate takes ~20 ticks; the catapult never waits.
    expect(longest.cat).toBeLessThan(5);
    expect(longest.ram).toBeLessThanOrEqual(22);
    // Before the fix: catapult at z 120, ram at z 123 after these 10 s.
    expect(cat.pos.z).toBeGreaterThan(126);
    expect(ram.pos.z).toBeLessThan(116);
  });
});
