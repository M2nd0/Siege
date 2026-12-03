import { describe, expect, it } from 'vitest';
import { applyWorldCommand } from '../match/commands';
import { planFormation } from '../units/formation';
import { spawnUnit } from '../units/spawn';
import { newWorld } from './helpers';

function arena() {
  const w = newWorld(1);
  const nav = w.nav;
  for (let z = 150; z < 210; z++)
    for (let x = 180; x < 260; x++) {
      nav.walkable[z * nav.size + x] = 1;
      nav.terrain[z * nav.size + x] = 0;
    }
  nav.terrainChanged();
  return w;
}

const line = { p0: { x: 200, z: 160 }, p1: { x: 220, z: 160 } };

describe('formation slots (UNIT_CONTROL v1.2 §4)', () => {
  it('line: slots lie on the line, spread evenly, front is the left of the drag direction', () => {
    const w = arena();
    const us = Array.from({ length: 5 }, (_, i) => spawnUnit(w, 'swordsman', 'ATT', 200 + i, 190));
    const p = planFormation(w, us, line);
    const xs = us.map((u) => p.plans.get(u.id)!.sx).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(200, 0);
    expect(xs[4]).toBeCloseTo(220, 0);
    for (const u of us) expect(p.plans.get(u.id)!.sz).toBeCloseTo(160, 0);
  });

  it('F3: a short line gets ranks behind it (max 4), melee in front, siege last', () => {
    const w = arena();
    const melee = Array.from({ length: 4 }, (_, i) =>
      spawnUnit(w, 'swordsman', 'ATT', 200 + i, 190),
    );
    const ranged = Array.from({ length: 4 }, (_, i) => spawnUnit(w, 'archer', 'ATT', 200 + i, 193));
    const siege = [spawnUnit(w, 'ram', 'ATT', 205, 196)];
    const short = { p0: { x: 205, z: 160 }, p1: { x: 208, z: 160 } };
    const p = planFormation(w, [...ranged, ...siege, ...melee], short);
    const z = (u: { id: number }) => p.plans.get(u.id)!.sz;
    // Back ranks are south (+z) of the line for a west→east drag.
    expect(Math.max(...melee.map(z))).toBeLessThanOrEqual(Math.min(...ranged.map(z)) + 1e-6);
    expect(Math.min(...siege.map(z))).toBeGreaterThanOrEqual(Math.max(...ranged.map(z)) - 1e-6);
    const ranks = new Set([...melee, ...ranged, ...siege].map((u) => Math.round(z(u) * 10)));
    expect(ranks.size).toBeLessThanOrEqual(4);
  });

  it('mirrored drag faces the other way', () => {
    const w = arena();
    const us = Array.from({ length: 4 }, (_, i) => spawnUnit(w, 'swordsman', 'ATT', 205 + i, 190));
    const short = { p0: { x: 208, z: 170 }, p1: { x: 205, z: 170 } };
    const a = planFormation(w, us, { p0: short.p1, p1: short.p0 });
    const b = planFormation(w, us, short);
    const za = Math.max(...us.map((u) => a.plans.get(u.id)!.sz));
    const zb = Math.min(...us.map((u) => b.plans.get(u.id)!.sz));
    expect(za).toBeGreaterThan(170);
    expect(zb).toBeLessThan(170);
  });

  it('column is 2 wide; box puts melee on the outside and siege in the middle', () => {
    const w = arena();
    const us = Array.from({ length: 6 }, (_, i) => spawnUnit(w, 'swordsman', 'ATT', 200 + i, 190));
    const col = planFormation(w, us, { ...line, preset: 'column' });
    const xs = new Set(us.map((u) => Math.round(col.plans.get(u.id)!.sx * 10)));
    expect(xs.size).toBe(2);
    const melee = Array.from({ length: 8 }, (_, i) =>
      spawnUnit(w, 'swordsman', 'ATT', 200 + i, 195),
    );
    const ram = spawnUnit(w, 'ram', 'ATT', 205, 200);
    const box = planFormation(w, [...melee, ram], { ...line, preset: 'box' });
    const c = { x: 210, z: 160 };
    const d = (id: number) => Math.hypot(box.plans.get(id)!.sx - c.x, box.plans.get(id)!.sz - c.z);
    expect(d(ram.id)).toBeLessThan(Math.min(...melee.map((u) => d(u.id))) + 1e-6);
  });

  it('F7: slots on blocked ground move to walkable ground, nothing is refused', () => {
    const w = arena();
    const nav = w.nav;
    for (let z = 158; z < 163; z++)
      for (let x = 204; x < 208; x++) nav.walkable[z * nav.size + x] = 0;
    nav.terrainChanged();
    const us = Array.from({ length: 6 }, (_, i) => spawnUnit(w, 'swordsman', 'ATT', 200 + i, 190));
    const p = planFormation(w, us, line);
    for (const u of us) {
      const pl = p.plans.get(u.id)!;
      expect(pl).not.toBeNull();
      expect(nav.walkable[Math.floor(pl.sz) * nav.size + Math.floor(pl.sx)]).toBe(1);
    }
  });

  it('command layer: validates the formation field', () => {
    const w = arena();
    const u = spawnUnit(w, 'swordsman', 'ATT', 200, 190);
    const base = {
      t: 'order' as const,
      unitIds: [u.id],
      kind: 'move' as const,
      point: { x: 210, z: 160 },
    };
    expect(applyWorldCommand(w, 0, 'ATT', { ...base, formation: line }).ok).toBe(true);
    const bad = applyWorldCommand(w, 0, 'ATT', {
      ...base,
      formation: { ...line, preset: 'wedge' as never },
    });
    expect(bad.ok).toBe(false);
    expect(
      applyWorldCommand(w, 0, 'ATT', { ...base, formation: { p0: { x: -5, z: 1 }, p1: line.p1 } })
        .ok,
    ).toBe(false);
  });
});
