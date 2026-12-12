import { describe, expect, it } from 'vitest';
import { useLegacyBuildTimes } from './legacyBuild';
import { ECONOMY, WORKERS, type EntityId } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { placeStructure } from '../structures/build';
import { repairCap, repairCostPerHp, startRebuild, startRepair } from '../structures/repair';
import { secondsToTicks } from '../time';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { newWorld, run, structuresOfType } from './helpers';

const ATT_HIT = { id: 0 as const, side: 'ATT' as const, x: 0, z: 0 };
const dmg = (w: World, s: StructureEntity, n: number): void => {
  applyDamage(w, s, n, ATT_HIT, 'melee');
};
const destroy = (w: World, s: StructureEntity): void => dmg(w, s, s.hp + 1);
/** Hit long ago (the 10 s repair block is over). */
const calm = (s: StructureEntity): void => {
  s.lastHitTick = -1e9;
};

function world(): World {
  const w = newWorld();
  w.economy.DEF.gold = 10_000;
  return w;
}

useLegacyBuildTimes();

describe('C2-4 gate and wall rules (v1.1 §6)', () => {
  it('gate HP: main 8000, inner 5000, built gate 2500', () => {
    const w = world();
    expect(structuresOfType(w, 'map_gate')[0]!.maxHp).toBe(8000);
    expect(structuresOfType(w, 'map_inner_gate')[0]!.maxHp).toBe(5000);
    w.phase = 'PREP';
    const r = placeStructure(w, 'gate', 85, 100, 0, 'DEF') as { ok: true; id: EntityId };
    expect(r.ok).toBe(true);
    expect((w.entities.get(r.id) as StructureEntity).maxHp).toBe(2500);
  });

  it('repair waits while the structure took damage in the last 10 s', () => {
    const w = world();
    const wall = structuresOfType(w, 'map_wall')[0]!;
    dmg(w, wall, 1000);
    const hp = wall.hp;
    expect(startRepair(w, wall.id).ok).toBe(true);
    run(w, secondsToTicks(ECONOMY.repairPauseOnHit) - 2);
    expect(wall.hp).toBe(hp);
    run(w, 4);
    expect(wall.hp).toBeGreaterThan(hp);
  });

  it('gates and walls repair only to 60 % in BATTLE/OVERTIME, 100 % in PREP', () => {
    const w = world();
    const gate = structuresOfType(w, 'map_gate')[0]!;
    dmg(w, gate, 6000);
    calm(gate);
    expect(repairCap(w, gate)).toBe(8000 * ECONOMY.battleRepairCapFrac);
    expect(startRepair(w, gate.id).ok).toBe(true);
    run(w, secondsToTicks(20));
    expect(gate.hp).toBeCloseTo(8000 * 0.6);
    expect(gate.repair).toBeNull();
    expect(startRepair(w, gate.id)).toEqual({ ok: false, reason: 'cap' });
    w.phase = 'OVERTIME';
    expect(startRepair(w, gate.id)).toEqual({ ok: false, reason: 'cap' });
    w.phase = 'PREP';
    expect(repairCap(w, gate)).toBe(8000);
    expect(startRepair(w, gate.id).ok).toBe(true);
    run(w, secondsToTicks(20));
    expect(gate.hp).toBe(8000);
    // Towers have no cap.
    w.phase = 'BATTLE';
    const r = placeStructure(w, 'arrowTower', 85, 100) as { ok: true; id: EntityId };
    expect(repairCap(w, w.entities.get(r.id) as StructureEntity)).toBe(600);
  });

  it('repair cost: gates ×3, walls ×1.5 the normal gold per HP', () => {
    const w = world();
    const gate = structuresOfType(w, 'map_gate')[0]!;
    const wall = structuresOfType(w, 'map_wall')[0]!;
    expect(repairCostPerHp(gate)).toBeCloseTo(ECONOMY.repairCostPerHp * 3);
    expect(repairCostPerHp(wall)).toBeCloseTo(ECONOMY.repairCostPerHp * 1.5);
    dmg(w, gate, 4000);
    calm(gate);
    const g0 = w.economy.DEF.gold;
    startRepair(w, gate.id);
    run(w, secondsToTicks(1));
    // WORKERS.repairFracPerSec × 8000 = 400 HP in 1 s × 0.24 g = 96 g (± income of 1 s).
    const expected = WORKERS.repairFracPerSec * gate.maxHp * repairCostPerHp(gate);
    const spent = g0 + 1 - w.economy.DEF.gold;
    expect(spent).toBeGreaterThanOrEqual(expected - 1);
    expect(spent).toBeLessThanOrEqual(expected + 2);
  });

  it('a destroyed main gate is not rebuilt: rebuild places a barricade', () => {
    const w = world();
    const gate = structuresOfType(w, 'map_gate')[0]!;
    destroy(w, gate);
    expect(gate.rubble).toBe(true);
    const r = startRebuild(w, gate.id) as { ok: true; id: EntityId };
    expect(r.ok).toBe(true);
    run(w, secondsToTicks(30));
    expect(gate.rubble).toBe(true);
    expect(gate.rebuild).toBeNull();
    expect(w.entities.get(r.id)!.kind).toBe('Structure');
  });

  it('barricade: 1200 HP, 200 g, 8 s build, 1 per gap, not repairable', () => {
    const w = world();
    const gate = structuresOfType(w, 'map_inner_gate')[0]!;
    destroy(w, gate);
    const g0 = w.economy.DEF.gold;
    const r = startRebuild(w, gate.id) as { ok: true; id: EntityId };
    expect(r.ok).toBe(true);
    expect(g0 - w.economy.DEF.gold).toBe(ECONOMY.barricade.cost);
    const b = w.entities.get(r.id) as StructureEntity;
    expect(b.type).toBe('barricade');
    expect(b.maxHp).toBe(1200);
    expect(b.hp).toBeCloseTo(1200 * ECONOMY.constructionStartHpFrac);
    expect(b.cells).toEqual(gate.cells);
    expect(w.nav.structAt[b.cells[0]!]).toBe(b.id);
    run(w, secondsToTicks(ECONOMY.barricade.seconds) + 1);
    expect(b.construction).toBeNull();
    expect(b.hp).toBeCloseTo(1200);
    expect(startRebuild(w, gate.id)).toEqual({ ok: false, reason: 'barricade_used' });
    dmg(w, b, 500);
    calm(b);
    expect(startRepair(w, b.id)).toEqual({ ok: false, reason: 'not_repairable' });
    destroy(w, b);
    expect(b.alive).toBe(false);
    expect(startRebuild(w, gate.id)).toEqual({ ok: false, reason: 'barricade_used' });
  });

  it('a destroyed outer wall segment rebuilds for 250 g in 12 s', () => {
    const w = world();
    const wall = structuresOfType(w, 'map_wall')[0]!;
    destroy(w, wall);
    const g0 = w.economy.DEF.gold;
    expect(startRebuild(w, wall.id).ok).toBe(true);
    expect(g0 - w.economy.DEF.gold).toBe(250);
    run(w, secondsToTicks(12) - 2);
    expect(wall.rubble).toBe(true);
    run(w, 3);
    expect(wall.rubble).toBe(false);
    expect(wall.hp).toBe(wall.maxHp);
  });
});
