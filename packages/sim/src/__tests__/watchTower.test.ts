import { describe, expect, it } from 'vitest';
import { CellFlag, UNIT_STATS, WATCH_TOWER } from '@siege/shared';
import { placeStructure } from '../structures/build';
import { spawnUnit } from '../units/spawn';
import type { World } from '../world/world';
import { newWorld, placeNear, run } from './helpers';

/** DECISIONS 2026-12-08: ATT scouts the forest; watch towers anywhere in and around it. */

const prepWorld = (): World => {
  const w = newWorld(1, true);
  w.phase = 'PREP';
  w.economy.ATT.gold = 10_000;
  w.economy.DEF.gold = 10_000;
  return w;
};

const isForest = (w: World, x: number, z: number): boolean =>
  (w.map.cellFlags[Math.floor(z) * w.map.size + Math.floor(x)]! & CellFlag.FOREST) !== 0;

describe('ATT scouting and watch towers', () => {
  it('ATT does not see the forest or the hill without a vision source', () => {
    const w = prepWorld();
    w.vis.compute(w);
    expect(isForest(w, 112, 228)).toBe(true);
    expect(w.vis.isVisible('ATT', 112, 228)).toBe(false);
    const hill = w.map.def.hill.center;
    expect(w.vis.isVisible('ATT', hill.x, hill.z)).toBe(false);
  });

  it('a watch tower can be placed deep in the forest by ATT only, and sees 32 m', () => {
    const w = prepWorld();
    expect(placeStructure(w, 'watchTower', 112, 228, 0, 'DEF')).toMatchObject({ ok: false });
    const t = placeNear(w, 'watchTower', 'ATT', 112, 228);
    expect(Math.hypot(t.pos.x - 112, t.pos.z - 228)).toBeLessThan(4);
    w.vis.compute(w);
    expect(w.vis.isVisible('ATT', t.pos.x + WATCH_TOWER.sight - 3, t.pos.z)).toBe(true);
    expect(w.vis.isVisible('ATT', t.pos.x + WATCH_TOWER.sight + 4, t.pos.z)).toBe(false);
  });

  it('a watch tower in the forest shoots DEF units in range', () => {
    const w = prepWorld();
    const t = placeNear(w, 'watchTower', 'ATT', 112, 228);
    w.phase = 'BATTLE';
    const near = spawnUnit(w, 'footman', 'DEF', t.pos.x + 12, t.pos.z);
    const far = spawnUnit(w, 'footman', 'DEF', t.pos.x + WATCH_TOWER.range + 8, t.pos.z);
    near.attack = null;
    far.attack = null;
    near.speed = 0;
    far.speed = 0;
    run(w, 8);
    const hp0 = UNIT_STATS.footman.hp;
    expect(near.hp).toBeLessThan(hp0);
    expect(far.hp).toBe(hp0);
  });
});
