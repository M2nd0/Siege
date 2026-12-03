import { describe, expect, it } from 'vitest';
import { UNIT_STATS } from '@siege/shared';
import { hitSourceOf } from '../combat/attack';
import { finalDamage, hitArea } from '../combat/damage';
import { isValidTarget } from '../combat/targeting';
import { orderHold } from '../units/orders';
import { orderAttackTarget } from '../units/orderQueue';
import { spawnUnit } from '../units/spawn';
import { mapStructure, newWorld, run } from './helpers';

/** Rule fix (DECISIONS P6): catapults never target or damage the core. */
describe('catapult vs core', () => {
  it('the core is never a valid catapult target and an order on it is refused', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    const cat = spawnUnit(w, 'catapult', 'ATT', 112.5, 152.5);
    expect(UNIT_STATS.catapult.ignoresCore).toBe(true);
    expect(isValidTarget(w, cat, core)).toBe(false);
    expect(orderAttackTarget(w, cat, core.id)).toBe(false);
    // Walls, gates and towers stay valid targets.
    expect(isValidTarget(w, cat, mapStructure(w, 'inner_gate'))).toBe(true);
    expect(orderAttackTarget(w, cat, mapStructure(w, 'inner_gate').id)).toBe(true);
  });

  it('catapult stones deal no damage to the core, splash included', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    const cat = spawnUnit(w, 'catapult', 'ATT', 112.5, 152.5);
    const src = hitSourceOf(w, cat);
    expect(finalDamage(w, core, src)).toBe(0);
    const foot = spawnUnit(w, 'footman', 'DEF', core.pos.x + 2.5, core.pos.z);
    foot.attack = null;
    orderHold(foot);
    run(w, 1); // spatial hash
    const hp = core.hp;
    hitArea(w, core.pos.x, core.pos.z, 3, { ...src, x: cat.pos.x, z: cat.pos.z }, 'aoe');
    expect(core.hp).toBe(hp);
    expect(foot.hp).toBe(foot.maxHp - UNIT_STATS.catapult.damage * UNIT_STATS.catapult.vsUnits);
    // Other units still hurt the core.
    const sw = spawnUnit(w, 'swordsman', 'ATT', 200, 200);
    expect(finalDamage(w, core, hitSourceOf(w, sw))).toBeGreaterThan(0);
  });

  it('a catapult with only the core in range never fires at it', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    // Remove every other DEF structure so the core is the only candidate.
    for (const e of w.entities.values()) {
      if (e.kind === 'Structure' && e.side === 'DEF' && e.type !== 'core') e.rubble = true;
    }
    const cat = spawnUnit(w, 'catapult', 'ATT', 112.5, 152.5);
    orderHold(cat);
    const hp = core.hp;
    const ev = run(w, 200);
    expect(cat.combat.targetId).toBe(0);
    expect(ev.some((e) => e.t === 'attack' && e.id === cat.id)).toBe(false);
    expect(core.hp).toBe(hp);
  });

  it('catapults attack structures only: an order on a unit is refused', () => {
    const w = newWorld();
    const cat = spawnUnit(w, 'catapult', 'ATT', 220.5, 128.5);
    const foot = spawnUnit(w, 'footman', 'DEF', 190.5, 128.5);
    expect(orderAttackTarget(w, cat, foot.id)).toBe(false);
    expect(isValidTarget(w, cat, foot)).toBe(false);
  });
});
