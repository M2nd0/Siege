import { describe, expect, it, onTestFinished } from 'vitest';
import { NAV, STRUCTURE_STATS } from '@siege/shared';
import { secondsToTicks } from '../time';
import { stepWorld } from '../world/step';
import { drainEvents, recomputeFlowFields } from '../world/world';
import { spawnUnit } from '../units/spawn';
import { followCoreFlow, orderMove } from '../units/orders';
import { applyDamage } from '../combat/damage';
import { damageStage, destroyStructure } from '../structures/structures';
import { mapStructure, newWorld, tracePath } from './helpers';

describe('structures', () => {
  it('destroying the gate makes FF_ATT_CORE pass through it at normal (rubble) cost', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const cell = gate.cells[0]!;
    expect(w.nav.entryCost(cell, 'ATT')).toBeCloseTo(
      1 + (gate.hp / NAV.destructibleHpPerCost) * STRUCTURE_STATS.map_gate.breachCostFactor,
    );
    const before = w.ffAttCore.dist[w.nav.node(0, 164, 128)]!;
    applyDamage(w, gate, gate.hp + 1, { id: 0, side: 'ATT', x: 160, z: 128 }, 'melee');
    expect(gate.rubble).toBe(true);
    expect(gate.alive).toBe(true); // kept for rebuild
    expect(w.nav.entryCost(cell, 'ATT')).toBeCloseTo(NAV.costMult.rubble);
    expect(w.nav.isOpen(cell, 'ATT')).toBe(true);
    recomputeFlowFields(w);
    const start = w.nav.node(0, 164, 128);
    expect(w.ffAttCore.dist[start]!).toBeLessThan(before);
    expect(tracePath(w, start).some((n) => gate.cells.includes(n))).toBe(true);
    const ev = drainEvents(w);
    expect(ev.some((e) => e.t === 'breach' && e.id === gate.id)).toBe(true);
    expect(ev.some((e) => e.t === 'death' && e.id === gate.id)).toBe(true);
  });

  it('a DEF unit walks through the intact gate, an ATT unit does not', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const def = spawnUnit(w, 'footman', 'DEF', 140.5, 128.5);
    expect(orderMove(w, def, 165.5, 128.5)).toBe(true);
    const att = spawnUnit(w, 'swordsman', 'ATT', 160.5, 120.5);
    att.attack = null; // must not break the gate in this test
    expect(orderMove(w, att, 140.5, 120.5)).toBe(true);
    for (let t = 0; t < secondsToTicks(20); t++) stepWorld(w);
    expect(def.pos.x).toBeGreaterThan(160);
    expect(att.pos.x).toBeGreaterThan(gate.rect.x1);
    expect(gate.rubble).toBe(false);
  });

  it('ATT units break the structure that blocks their flow-field path', () => {
    // These tests are about wall breaking, not water: make the moat cheap to path through (drowning is off in tests).
    const costs = NAV.costMult as { moat: number };
    const moatCost = costs.moat;
    costs.moat = 2.5;
    onTestFinished(() => {
      costs.moat = moatCost;
    });
    const w = newWorld();
    const seg = mapStructure(w, 'outer_west_10'); // weak segment z 128..132
    expect(seg.type).toBe('map_wall_weak');
    const units = [0, 1, 2].map((i) => spawnUnit(w, 'swordsman', 'ATT', 64.5, 129 + i * 0.9));
    for (const u of units) followCoreFlow(u);
    for (let t = 0; t < secondsToTicks(20); t++) stepWorld(w);
    const hit =
      mapStructure(w, 'outer_west_10').hp < seg.maxHp ||
      [9, 11].some((k) => {
        const s = mapStructure(w, `outer_west_${k}`);
        return s.hp < s.maxHp;
      });
    expect(hit).toBe(true);
  });

  it('a breached wall segment becomes rubble: passable, slower, no wall-walk above', () => {
    const w = newWorld();
    const seg = mapStructure(w, 'outer_west_10');
    const onTop = spawnUnit(w, 'footman', 'DEF', 73, 130, 1);
    destroyStructure(w, seg, 'ATT', 'melee');
    const cell = seg.cells[0]!;
    expect(w.nav.isOpen(cell, 'ATT')).toBe(true);
    expect(w.nav.isOpen(cell, 'DEF')).toBe(true);
    expect(w.nav.speedMult(cell)).toBe(NAV.speedMult.rubble);
    expect(w.nav.walkable[w.nav.n + cell]).toBe(0);
    stepWorld(w);
    expect(onTop.layer).toBe(0);
    expect(onTop.pos.y).toBeLessThan(1);
    // Rubble is not a target any more.
    const before = seg.hp;
    applyDamage(w, seg, 100, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(seg.hp).toBe(before);
  });

  it('emits damage stage changes at 66 % and 33 % HP', () => {
    const w = newWorld();
    const seg = mapStructure(w, 'outer_north_5');
    expect(damageStage(seg.maxHp, seg.maxHp)).toBe(0);
    applyDamage(w, seg, seg.maxHp * 0.4, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    applyDamage(w, seg, seg.maxHp * 0.3, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    const stages = drainEvents(w).filter((e) => e.t === 'structure_stage');
    expect(stages).toEqual([
      { t: 'structure_stage', id: seg.id, stage: 1 },
      { t: 'structure_stage', id: seg.id, stage: 2 },
    ]);
  });

  it('map structures start with the HP from the balance table', () => {
    const w = newWorld();
    expect(mapStructure(w, 'outer_gate').hp).toBe(8000);
    expect(mapStructure(w, 'outer_west_10').hp).toBe(900);
    expect(mapStructure(w, 'outer_north_0').hp).toBe(1500);
    expect(mapStructure(w, 'inner_gate').hp).toBe(5000);
    expect(mapStructure(w, 'inner_north_0').hp).toBe(2000);
    expect(mapStructure(w, 'core').hp).toBe(6000);
  });

  it('destroying the core flags it for the round logic', () => {
    const w = newWorld();
    const core = mapStructure(w, 'core');
    applyDamage(w, core, core.hp, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(w.coreDestroyed).toBe(true);
  });
});
