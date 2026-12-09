import { describe, expect, it } from 'vitest';
import { UNIT_STATS } from '@siege/shared';
import { hitSourceOf } from '../combat/attack';
import { finalDamage } from '../combat/damage';
import { hasStatus } from '../combat/status';
import { orderHold } from '../units/orders';
import { orderAttackTarget } from '../units/orderQueue';
import { spawnUnit } from '../units/spawn';
import { mapStructure, newWorld, run } from './helpers';

describe('attacker units (TECH_PLAN §5.6, §6.3)', () => {
  it('swordsman deals ×0.5 to structures', () => {
    const w = newWorld();
    const u = spawnUnit(w, 'swordsman', 'ATT', 200, 200);
    expect(finalDamage(w, mapStructure(w, 'outer_north_5'), hitSourceOf(w, u))).toBe(7);
  });

  it('shieldbearer aura: −30 % ranged damage to allies within 4 m, no stacking, melee unaffected', () => {
    const w = newWorld();
    const t = spawnUnit(w, 'swordsman', 'ATT', 200, 200);
    const archer = spawnUnit(w, 'crossbowman', 'DEF', 220, 200);
    const melee = spawnUnit(w, 'footman', 'DEF', 201, 200);
    const ranged = hitSourceOf(w, archer);
    run(w, 1);
    expect(finalDamage(w, t, ranged)).toBeCloseTo(22);
    spawnUnit(w, 'shieldbearer', 'ATT', 203, 200);
    run(w, 1);
    expect(finalDamage(w, t, ranged)).toBeCloseTo(22 * 0.7);
    spawnUnit(w, 'shieldbearer', 'ATT', 200, 203);
    run(w, 1);
    expect(finalDamage(w, t, ranged)).toBeCloseTo(22 * 0.7);
    expect(finalDamage(w, t, hitSourceOf(w, melee))).toBeCloseTo(14);
  });

  it('archer deals ×0.2 to structures', () => {
    const w = newWorld();
    const u = spawnUnit(w, 'archer', 'ATT', 200, 200);
    expect(finalDamage(w, mapStructure(w, 'outer_north_5'), hitSourceOf(w, u))).toBeCloseTo(2.4);
  });

  it('ram: structures only, gate ×1.0, walls ×0.4, arrows ×0.3, knocks back infantry in front', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const ram = spawnUnit(w, 'ram', 'ATT', 155.4, 128.5);
    const arrow = hitSourceOf(w, spawnUnit(w, 'crossbowman', 'DEF', 180, 100));
    expect(finalDamage(w, ram, arrow)).toBeCloseTo(22 * 0.3);
    expect(finalDamage(w, mapStructure(w, 'outer_east_2'), hitSourceOf(w, ram))).toBeCloseTo(72);
    expect(finalDamage(w, gate, hitSourceOf(w, ram))).toBe(180);
    const foot = spawnUnit(w, 'footman', 'DEF', 153.3, 126.6);
    foot.attack = null;
    orderHold(ram);
    run(w, 10);
    expect(ram.combat.targetId).not.toBe(foot.id); // never targets units
    orderAttackTarget(w, ram, gate.id);
    const ev = run(w, 60);
    expect(ev.some((e) => e.t === 'damage' && e.id === gate.id && e.amount === 180)).toBe(true);
    expect(ev.some((e) => e.t === 'knockback' && e.id === foot.id && e.meters === 2)).toBe(true);
    expect(ev.some((e) => e.t === 'damage' && e.id === foot.id)).toBe(false);
  });

  it('catapult never auto-targets a gate (only on order), and never fires closer than 12 m', () => {
    const w = newWorld();
    const cat = spawnUnit(w, 'catapult', 'ATT', 194.5, 128.5);
    orderHold(cat);
    const foot = spawnUnit(w, 'footman', 'DEF', 185.5, 128.5);
    foot.attack = null;
    // Line of sight: a spotter gives vision of the gate (catapult sight 14 m < range).
    const gate0 = mapStructure(w, 'outer_gate');
    const spot = spawnUnit(w, 'swordsman', 'ATT', gate0.rect.x1 + 6, 136.5);
    spot.attack = null;
    orderHold(spot);
    run(w, 10);
    // Walls and gates only on an explicit order (DECISIONS 2026-12-09).
    expect(cat.combat.targetId).toBe(0);
    expect(orderAttackTarget(w, cat, gate0.id)).toBe(true);
    run(w, 10);
    expect(cat.combat.targetId).toBe(gate0.id);
    const near = spawnUnit(w, 'footman', 'DEF', 194.5, 120.5);
    near.attack = null;
    const w2 = newWorld();
    const cat2 = spawnUnit(w2, 'catapult', 'ATT', 160.5, 140.5);
    orderHold(cat2);
    const close = spawnUnit(w2, 'footman', 'DEF', 166.5, 140.5);
    orderAttackTarget(w2, cat2, close.id);
    const ev = run(w2, 100);
    expect(ev.some((e) => e.t === 'attack' && e.id === cat2.id && e.targetId === close.id)).toBe(
      false,
    );
  });

  it('sniper is invisible to DEF in the forest until it fires, and again 3 s later', () => {
    const w = newWorld();
    const sn = spawnUnit(w, 'sniper', 'ATT', 30.5, 200.5);
    orderHold(sn);
    run(w, 2);
    expect(hasStatus(sn.statuses, 'invisible', w.tick - 1)).toBe(true);
    // 15 m: within both sides' sight (line of sight, DECISIONS "LOS").
    const cb = spawnUnit(w, 'crossbowman', 'DEF', 30.5, 215.5);
    orderHold(cb);
    let fired = -1;
    let seenAfterFire = false;
    for (let i = 0; i < 200; i++) {
      const ev = run(w, 1);
      if (fired < 0 && ev.some((e) => e.t === 'attack' && e.id === sn.id)) fired = w.tick;
      if (fired >= 0 && cb.combat.targetId === sn.id && !seenAfterFire) {
        seenAfterFire = true;
        cb.attack = null; // keep the sniper alive for the re-stealth check
      }
      if (fired >= 0 && w.tick - fired > 70) break;
    }
    expect(fired).toBeGreaterThan(0);
    expect(seenAfterFire).toBe(true);
    expect(hasStatus(sn.statuses, 'invisible', w.tick - 1)).toBe(true);
    const plain = spawnUnit(w, 'sniper', 'ATT', 200.5, 128.5);
    run(w, 2);
    expect(hasStatus(plain.statuses, 'invisible', w.tick - 1)).toBe(false);
  });

  it('troll: ×2 vs structures, knocks units back 3 m', () => {
    const w = newWorld();
    const troll = spawnUnit(w, 'troll', 'ATT', 200.5, 200.5);
    expect(finalDamage(w, mapStructure(w, 'outer_north_5'), hitSourceOf(w, troll))).toBe(120);
    const foot = spawnUnit(w, 'footman', 'DEF', 203.5, 200.5);
    foot.attack = null;
    orderHold(foot);
    const ev = run(w, 40);
    expect(ev.some((e) => e.t === 'knockback' && e.id === foot.id && e.meters === 3)).toBe(true);
    expect(UNIT_STATS.troll.pop).toBe(5);
  });
});
