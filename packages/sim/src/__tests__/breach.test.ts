import { NAV } from '@siege/shared';
import { describe, expect, it, onTestFinished } from 'vitest';
import { STRUCTURE_STATS } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { spawnUnit } from '../units/spawn';
import { pickRamGate } from '../units/ram';
import { sendWave } from '../waves/waves';
import { secondsToTicks } from '../time';
import { mapStructure, newWorld, run, tracePath } from './helpers';

describe('breach cost factor and ram gate targeting', () => {
  it('gates use breachCostFactor 0.3, walls and other structures 1.0', () => {
    expect(STRUCTURE_STATS.map_gate.breachCostFactor * STRUCTURE_STATS.map_gate.hp).toBeCloseTo(
      900,
    );
    expect(STRUCTURE_STATS.map_inner_gate.breachCostFactor * 5000).toBeCloseTo(750);
    expect(STRUCTURE_STATS.gate.breachCostFactor * 2500).toBeCloseTo(450);
    expect(STRUCTURE_STATS.map_wall.breachCostFactor).toBe(1);
    expect(STRUCTURE_STATS.stoneWall.breachCostFactor).toBe(1);
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    expect(w.nav.entryCost(gate.cells[0]!, 'ATT')).toBeCloseTo(1 + (8000 / 150) * 0.1125);
    const wall = mapStructure(w, 'outer_east_8');
    expect(w.nav.entryCost(wall.cells[0]!, 'ATT')).toBeCloseTo(1 + 1500 / 150);
  });

  it('the R1 infantry path goes through the main gate, not the adjacent wall', () => {
    const w = newWorld();
    const gate = mapStructure(w, 'outer_gate');
    const beside = ['outer_east_8', 'outer_east_11'].map((k) => mapStructure(w, k));
    for (let z = 125; z <= 131; z += 2) {
      const path = tracePath(w, w.nav.node(0, 164, z));
      expect(path.some((n) => gate.cells.includes(n))).toBe(true);
      for (const s of beside) expect(path.some((n) => s.cells.includes(n))).toBe(false);
      // …and then through the inner gate.
      const inner = mapStructure(w, 'inner_gate');
      expect(path.some((n) => inner.cells.includes(n))).toBe(true);
    }
    // Infantry sent on R1 hits the gate, not the walls beside it.
    const units = Array.from({ length: 8 }, (_, i) =>
      spawnUnit(w, 'swordsman', 'ATT', 176.5 + (i % 4), 126.5 + Math.floor(i / 4) * 2),
    );
    expect(sendWave(w, { unitIds: units.map((u) => u.id), route: 'R1' }).ok).toBe(true);
    const ev = run(w, secondsToTicks(30));
    expect(ev.some((e) => e.t === 'damage' && e.id === gate.id)).toBe(true);
    for (const s of beside) expect(ev.some((e) => e.t === 'damage' && e.id === s.id)).toBe(false);
  });

  it('a ram on R1 attacks map_gate, then the inner gate', () => {
    const w = newWorld(2);
    const gate = mapStructure(w, 'outer_gate');
    const inner = mapStructure(w, 'inner_gate');
    const ram = spawnUnit(w, 'ram', 'ATT', 200.5, 128.5);
    expect(sendWave(w, { unitIds: [ram.id], route: 'R1' }).ok).toBe(true);
    const ev = run(w, secondsToTicks(40)); // 26 s to the gate, a few hits (3000 HP)
    const rammed = ev.filter((e) => e.t === 'damage' && e.sourceId === ram.id);
    expect(rammed.length).toBeGreaterThan(0);
    expect(rammed.every((e) => e.t === 'damage' && e.id === gate.id)).toBe(true);
    expect(ram.combat.targetId).toBe(gate.id);
    // Gate down: the ram goes on to the inner gate.
    applyDamage(w, gate, gate.hp, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    run(w, secondsToTicks(1));
    expect(ram.combat.targetId).toBe(inner.id);
    const ev2 = run(w, secondsToTicks(40));
    expect(ev2.some((e) => e.t === 'damage' && e.sourceId === ram.id && e.id === inner.id)).toBe(
      true,
    );
  });

  it('with no gate reachable on its route (R2, west wall) the ram breaks walls instead', () => {
    // These tests are about wall breaking, not water: make the moat cheap to path through (drowning is off in tests).
    const costs = NAV.costMult as { moat: number };
    const moatCost = costs.moat;
    costs.moat = 2.5;
    onTestFinished(() => {
      costs.moat = moatCost;
    });
    const w = newWorld();
    const ram = spawnUnit(w, 'ram', 'ATT', 56.5, 126.5);
    expect(pickRamGate(w, ram)).toBeNull(); // main gate is around the castle, inner gate walled in
    expect(sendWave(w, { unitIds: [ram.id], route: 'R2' }).ok).toBe(true);
    const ev = run(w, secondsToTicks(40));
    const hits = ev.filter((e) => e.t === 'damage' && e.sourceId === ram.id);
    expect(hits.length).toBeGreaterThan(0);
    for (const e of hits) {
      const s = w.entities.get(e.t === 'damage' ? e.id : (0 as never));
      expect(s?.kind === 'Structure' && s.type).toMatch(/wall/);
    }
  });
});
