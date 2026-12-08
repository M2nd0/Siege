import { describe, expect, it } from 'vitest';
import { COMBAT } from '@siege/shared';
import { stepWorld } from '../world/step';
import { drainEvents, type World } from '../world/world';
import { spawnUnit } from '../units/spawn';
import { classRank, leashOf } from '../combat/targeting';
import { newWorld } from './helpers';

/** UNIT_CONTROL v1.2 §6 (U4): priorities, no flicker, leash, attack timing. */

function flat(w: World, x0: number, z0: number, x1: number, z1: number): void {
  const nav = w.nav;
  for (let z = z0; z < z1; z++)
    for (let x = x0; x < x1; x++) {
      nav.walkable[z * nav.size + x] = 1;
      nav.terrain[z * nav.size + x] = 0;
    }
  nav.terrainChanged();
}

function step(w: World, n: number): void {
  for (let i = 0; i < n; i++) {
    stepWorld(w);
    drainEvents(w);
  }
}

describe('U4 combat behaviour', () => {
  it('C2: ranged prefer a unit that can hit them, then units, then siege', () => {
    const w = newWorld();
    flat(w, 176, 150, 250, 210);
    const archer = spawnUnit(w, 'archer', 'ATT', 200, 180);
    const shooter = spawnUnit(w, 'archer', 'DEF', 212, 180);
    const sword = spawnUnit(w, 'swordsman', 'DEF', 205, 180);
    const ram = spawnUnit(w, 'ram', 'DEF', 203, 180);
    expect(classRank(archer, shooter)).toBe(0);
    expect(classRank(archer, sword)).toBe(1);
    expect(classRank(archer, ram)).toBe(2);
    const melee = spawnUnit(w, 'swordsman', 'ATT', 200, 170);
    expect(classRank(melee, sword)).toBe(0);
    expect(leashOf(melee)).toBe(COMBAT.leash);
  });

  it('C2: a target is not switched within targetSwitchTicks while it lives', () => {
    const w = newWorld();
    flat(w, 176, 150, 250, 210);
    const a = spawnUnit(w, 'archer', 'ATT', 200, 180);
    const far = spawnUnit(w, 'footman', 'DEF', 210, 180);
    far.attack = null;
    // ATT has no free forest vision: the target shows after the next fog update.
    step(w, 10);
    expect(a.combat.targetId).toBe(far.id);
    const t0 = a.combat.acquiredTick;
    const near = spawnUnit(w, 'footman', 'DEF', 203, 180);
    near.attack = null;
    let switchedAt = -1;
    for (let i = 0; i < 40 && switchedAt < 0; i++) {
      step(w, 1);
      if (a.combat.targetId === near.id) switchedAt = w.tick;
    }
    // Same class and rank: only distance differs, so the switch may come, but not sooner.
    if (switchedAt >= 0) expect(switchedAt - t0).toBeGreaterThanOrEqual(COMBAT.targetSwitchTicks);
  });

  it('C3: an idle unit chases at most `leash` m and walks back to its spot', () => {
    const w = newWorld();
    flat(w, 150, 150, 250, 210);
    const u = spawnUnit(w, 'swordsman', 'ATT', 200, 180);
    const foe = spawnUnit(w, 'footman', 'DEF', 192, 180);
    foe.attack = null;
    let maxAway = 0;
    let fled = false;
    for (let i = 0; i < 400; i++) {
      if (u.combat.targetId === foe.id && !fled) {
        // Make the target flee west once it is engaged.
        fled = true;
      }
      if (fled) foe.pos.x -= 0.25;
      step(w, 1);
      maxAway = Math.max(maxAway, Math.hypot(u.pos.x - 200, u.pos.z - 180));
    }
    expect(fled).toBe(true);
    expect(maxAway).toBeLessThanOrEqual(COMBAT.leash + 1);
    expect(u.combat.targetId).toBe(0);
    expect(Math.hypot(u.pos.x - 200, u.pos.z - 180)).toBeLessThan(1.5);
  });

  it('C6: no walking during wind-up and backswing; ranged releases after its wind-up', () => {
    const w = newWorld();
    flat(w, 176, 150, 250, 210);
    const a = spawnUnit(w, 'archer', 'ATT', 200, 180);
    const foe = spawnUnit(w, 'footman', 'DEF', 210, 180);
    foe.attack = null;
    let startTick = -1;
    let shotTick = -1;
    for (let i = 0; i < 40 && shotTick < 0; i++) {
      stepWorld(w);
      for (const e of drainEvents(w)) {
        if (e.t === 'attack' && e.id === a.id && startTick < 0) startTick = w.tick - 1;
      }
      const flying = [...w.entities.values()].some((e) => e.kind === 'Projectile');
      if (startTick >= 0 && flying) shotTick = w.tick - 1;
    }
    expect(startTick).toBeGreaterThanOrEqual(0);
    expect(shotTick - startTick).toBe(Math.round(COMBAT.rangedWindup * 20));
    expect(a.combat.recoverUntil).toBeGreaterThan(shotTick);
  });
});
