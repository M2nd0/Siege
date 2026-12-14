import { PONTOON } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { newWorld } from './helpers';
import { stepWorld } from '../world/step';
import { spawnUnit } from '../units/spawn';
import { destroyStructure } from '../structures/structures';
import type { StructureEntity } from '../world/entities';

const pontoons = (w: ReturnType<typeof newWorld>): StructureEntity[] =>
  [...w.entities.values()].filter(
    (e): e is StructureEntity => e.kind === 'Structure' && e.type === 'pontoon' && e.alive,
  );

describe('pontooner lays a pontoon bridge over the moat', () => {
  it('an idle pontooner at the shore is used up and the moat becomes walkable', () => {
    const w = newWorld(1, false, true);
    const p = spawnUnit(w, 'pontooner', 'ATT', 65.3, 110.5); // west shore, moat x 66..72
    expect(w.nav.isMoat(w.nav.nodeAt(0, 69.5, 110.5))).toBe(true);
    stepWorld(w);
    expect(p.alive).toBe(false);
    expect(pontoons(w)).toHaveLength(1);
    expect(w.nav.isMoat(w.nav.nodeAt(0, 69.5, 110.5))).toBe(false);
    // Another unit stands on the bridge and lives.
    const other = spawnUnit(w, 'swordsman', 'ATT', 69.5, 110.5);
    stepWorld(w);
    expect(other.alive).toBe(true);
  });

  it('a pontooner far from the water does nothing', () => {
    const w = newWorld(1, false, true);
    const p = spawnUnit(w, 'pontooner', 'ATT', 240.5, 128.5);
    stepWorld(w);
    expect(p.alive).toBe(true);
    expect(pontoons(w)).toHaveLength(0);
  });

  it('the bridge stays until it is destroyed', () => {
    const w = newWorld(1, false, true);
    spawnUnit(w, 'pontooner', 'ATT', 65.3, 110.5);
    stepWorld(w);
    for (let i = 0; i < 20 * 200; i++) stepWorld(w);
    expect(pontoons(w)).toHaveLength(1);
  });

  it('a catapult drives over the bridge and the bridge stands', () => {
    const w = newWorld(1, false, true);
    spawnUnit(w, 'pontooner', 'ATT', 65.3, 110.5);
    stepWorld(w);
    const cat = spawnUnit(w, 'catapult', 'ATT', 69.5, 110.5);
    const inf = spawnUnit(w, 'swordsman', 'ATT', 71.5, 110.5);
    stepWorld(w);
    stepWorld(w);
    expect(pontoons(w)).toHaveLength(1);
    expect(cat.alive).toBe(true);
    expect(inf.alive).toBe(true);
  });

  it('an idle pontooner away from the water walks to the nearest crossing and lays the bridge', () => {
    const w = newWorld(1, false, true);
    const p = spawnUnit(w, 'pontooner', 'ATT', 60.5, 110.5); // 5 m from the west moat
    for (let i = 0; i < 20 * 30 && p.alive; i++) stepWorld(w);
    expect(p.alive).toBe(false);
    expect(pontoons(w)).toHaveLength(1);
  });

  it('destroying the bridge restores the water and drowns whoever stands on it', () => {
    const w = newWorld(1, false, true);
    spawnUnit(w, 'pontooner', 'ATT', 65.3, 110.5);
    stepWorld(w);
    const other = spawnUnit(w, 'swordsman', 'ATT', 69.5, 110.5);
    destroyStructure(w, pontoons(w)[0]!, 'DEF', 'projectile');
    stepWorld(w);
    expect(w.nav.isMoat(w.nav.nodeAt(0, 69.5, 110.5))).toBe(true);
    expect(other.alive).toBe(false);
  });

  it('at most PONTOON.maxActive bridges stand at once', () => {
    const w = newWorld(1, false, true);
    for (let i = 0; i < PONTOON.maxActive + 2; i++) {
      spawnUnit(w, 'pontooner', 'ATT', 65.3, 100.5 + i * 8);
    }
    stepWorld(w);
    expect(pontoons(w)).toHaveLength(PONTOON.maxActive);
  });
});
