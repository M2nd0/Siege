import { describe, expect, it } from 'vitest';
import { hitSourceOf } from '../combat/attack';
import { finalDamage } from '../combat/damage';
import { isValidTarget } from '../combat/targeting';
import { orderHold } from '../units/orders';
import { orderAttackTarget } from '../units/orderQueue';
import { spawnUnit } from '../units/spawn';
import { mapStructure, newWorld, run } from './helpers';

/** DECISIONS 2026-12-09: catapults may hit the core, for ×0.8 damage; plain walls only on order. */
describe('catapult vs core and walls', () => {
  it('the core is a valid catapult target and an order on it is accepted', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    const cat = spawnUnit(w, 'catapult', 'ATT', 112.5, 152.5);
    expect(isValidTarget(w, cat, core)).toBe(true);
    expect(orderAttackTarget(w, cat, core.id)).toBe(true);
  });

  it('catapult stones hit the core for slightly less than other structures', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    const cat = spawnUnit(w, 'catapult', 'ATT', 112.5, 152.5);
    const src = hitSourceOf(w, cat);
    const dmg = finalDamage(w, core, src);
    expect(dmg).toBeGreaterThan(0);
    const plain = finalDamage(w, core, { ...src, attackerType: undefined });
    expect(dmg).toBeCloseTo(plain * 0.8);
  });

  it('an idle catapult never shells a plain wall by itself', () => {
    const w = newWorld();
    const wall = mapStructure(w, 'outer_east_8');
    const cat = spawnUnit(w, 'catapult', 'ATT', wall.pos.x + 30, wall.pos.z);
    orderHold(cat);
    const spot = spawnUnit(w, 'swordsman', 'ATT', wall.pos.x + 20, wall.pos.z);
    spot.attack = null;
    orderHold(spot);
    for (const e of w.entities.values()) {
      if (e.kind === 'Structure' && e.side === 'DEF' && e.id !== wall.id) e.rubble = true;
    }
    run(w, 100);
    expect(cat.combat.targetId).toBe(0);
    expect(wall.hp).toBe(wall.maxHp);
  });

  it('catapults attack structures only: an order on a unit is refused', () => {
    const w = newWorld();
    const cat = spawnUnit(w, 'catapult', 'ATT', 220.5, 128.5);
    const foot = spawnUnit(w, 'footman', 'DEF', 190.5, 128.5);
    expect(orderAttackTarget(w, cat, foot.id)).toBe(false);
    expect(isValidTarget(w, cat, foot)).toBe(false);
  });
});
