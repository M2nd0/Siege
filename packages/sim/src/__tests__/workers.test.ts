import { WORKERS, UNIT_STATS, type EntityId } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { applyDamage } from '../combat/damage';
import { liveGuards } from '../units/guards';
import { secondsToTicks } from '../time';
import { destroyStructure } from '../structures/structures';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { newWorld, placeNear, run, structuresOfType } from './helpers';

const hit = { id: 0 as const, side: 'ATT' as const, x: 0, z: 0 };

/** A finished masons' hut, placed in PREP (instant). */
function hutIn(w: World): StructureEntity {
  return placeNear(w, 'masonHut', 'DEF', 100, 120);
}

const workersOf = (w: World, hutId: EntityId): UnitEntity[] =>
  [...w.entities.values()].filter(
    (e): e is UnitEntity =>
      e.kind === 'Unit' && e.alive && e.type === 'worker' && e.anchorId === hutId,
  );

describe('masons hut and workers (DECISIONS 2026-12-12)', () => {
  it('trains perHut workers, one per trainSeconds, paying the gold', () => {
    const w = newWorld(1);
    w.phase = 'PREP';
    w.economy.DEF.gold = 1000;
    w.economy.DEF.incomeAcc = -1e9; // isolate the training cost from income
    const hut = hutIn(w);
    const g0 = w.economy.DEF.gold; // after the hut's own cost
    run(w, secondsToTicks(WORKERS.trainSeconds) + 2);
    expect(workersOf(w, hut.id).length).toBe(1);
    expect(g0 - w.economy.DEF.gold).toBe(WORKERS.cost);
    run(w, secondsToTicks(WORKERS.trainSeconds * WORKERS.perHut + 2));
    expect(workersOf(w, hut.id).length).toBe(WORKERS.perHut);
    // Full hut: no more training.
    const gold = w.economy.DEF.gold;
    run(w, secondsToTicks(WORKERS.trainSeconds * 2));
    expect(workersOf(w, hut.id).length).toBe(WORKERS.perHut);
    expect(w.economy.DEF.gold).toBeGreaterThanOrEqual(gold);
  });

  it('workers never fight and are not guards', () => {
    expect(UNIT_STATS.worker.attack).toBe('none');
    const w = newWorld(1);
    w.phase = 'PREP';
    w.economy.DEF.gold = 1000;
    hutIn(w);
    run(w, secondsToTicks(WORKERS.trainSeconds * 2));
    expect(liveGuards(w)).toBe(0);
  });

  it('a worker walks to a damaged wall, repairs it and then goes idle', () => {
    const w = newWorld(1);
    w.phase = 'PREP';
    w.economy.DEF.gold = 1000;
    hutIn(w);
    run(w, secondsToTicks(WORKERS.trainSeconds + 1));
    const wall = structuresOfType(w, 'map_wall').find((s) => s.side === 'DEF')!;
    applyDamage(w, wall, 300, hit, 'melee');
    const hp = wall.hp;
    // Walk plus repair: the wall heals to full, the worker's job ends.
    run(w, secondsToTicks(120));
    expect(wall.hp).toBeGreaterThan(hp);
    expect(wall.hp).toBeCloseTo(wall.maxHp, 0);
    expect(wall.repair).toBeNull();
    const worker = workersOf(
      w,
      [...w.entities.values()].find((e) => e.kind === 'Structure' && e.type === 'masonHut')!.id,
    )[0]!;
    expect(worker.worker!.targetId).toBe(0);
  });

  it('destroying the hut kills its workers and their repairs stop', () => {
    const w = newWorld(1);
    w.phase = 'PREP';
    w.economy.DEF.gold = 1000;
    const hut = hutIn(w);
    run(w, secondsToTicks(WORKERS.trainSeconds * 2));
    const wall = structuresOfType(w, 'map_wall').find((s) => s.side === 'DEF')!;
    applyDamage(w, wall, 300, hit, 'melee');
    run(w, secondsToTicks(20));
    destroyStructure(w, hut, 'ATT', 'melee');
    run(w, 2);
    expect(workersOf(w, hut.id).length).toBe(0);
    expect(wall.repair).toBeNull();
  });
});
