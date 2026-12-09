import { describe, expect, it } from 'vitest';
import { UNIT_STATS } from '@siege/shared';
import { orderAttackTarget } from '../units/orderQueue';
import { spawnUnit } from '../units/spawn';
import { reach } from '../combat/targeting';
import { mapStructure, newWorld, run } from './helpers';
import { secondsToTicks } from '../time';

/** DECISIONS 2026-12-08: catapults fire steadily at known structures and back off when too close. */
describe('catapult feel', () => {
  it('an idle catapult does not shell walls or gates by itself (DECISIONS 2026-12-09)', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const cat = spawnUnit(w, 'catapult', 'ATT', gate.pos.x + 32, gate.pos.z);
    const ev = run(w, secondsToTicks(20));
    expect(ev.some((e) => e.t === 'attack' && e.id === cat.id)).toBe(false);
    expect(gate.hp).toBe(gate.maxHp);
  });

  it('a lone ordered catapult (no spotter) keeps shelling the gate in range at its attack interval', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const cat = spawnUnit(w, 'catapult', 'ATT', gate.pos.x + 32, gate.pos.z);
    expect(orderAttackTarget(w, cat, gate.id)).toBe(true);
    const ev = run(w, secondsToTicks(40));
    const shots = ev.filter((e) => e.t === 'attack' && e.id === cat.id).length;
    // 40 s / 6 s interval: at least 5 shots, none skipped for lack of vision.
    expect(shots).toBeGreaterThanOrEqual(Math.floor(40 / UNIT_STATS.catapult.interval) - 1);
    expect(gate.hp).toBeLessThan(gate.maxHp);
  });

  it('ordered to attack a structure closer than its minimum range, it backs off and fires', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const cat = spawnUnit(w, 'catapult', 'ATT', gate.pos.x + 7, gate.pos.z);
    expect(reach(cat, gate)).toBeLessThan(UNIT_STATS.catapult.minRange);
    expect(orderAttackTarget(w, cat, gate.id)).toBe(true);
    const ev = run(w, secondsToTicks(25));
    expect(reach(cat, gate)).toBeGreaterThanOrEqual(UNIT_STATS.catapult.minRange);
    expect(ev.some((e) => e.t === 'attack' && e.id === cat.id)).toBe(true);
  });
});
