import { describe, expect, it } from 'vitest';
import { secondsToTicks } from '../time';
import { stepWorld } from '../world/step';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { spawnUnit } from '../units/spawn';
import { followCoreFlow, orderMove, sendAlongRoute } from '../units/orders';
import { applyStatus } from '../combat/status';
import { newWorld } from './helpers';

/** Largest pairwise overlap as a fraction of the smaller radius (same layer only). */
function maxOverlap(units: UnitEntity[]): number {
  let worst = 0;
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]!;
      const b = units[j]!;
      if (!a.alive || !b.alive || a.layer !== b.layer || a.move.link || b.move.link) continue;
      const d = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
      const o = (a.radius + b.radius - d) / Math.min(a.radius, b.radius);
      if (o > worst) worst = o;
    }
  }
  return worst;
}

const inGateArea = (u: UnitEntity) =>
  u.pos.x >= 150 && u.pos.x <= 174 && u.pos.z >= 110 && u.pos.z <= 146;

function spawnBlock(w: World, n: number, x0: number, z0: number): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (let i = 0; i < n; i++) {
    out.push(spawnUnit(w, 'swordsman', 'ATT', x0 + (i % 6) * 1.5, z0 + Math.floor(i / 6) * 1.5));
  }
  return out;
}

describe('unit movement', () => {
  it('30 swordsmen on R1 reach the gate area within 40 s without overlapping > 30 % of radius', () => {
    const w = newWorld(3);
    const units = spawnBlock(w, 30, 236, 124);
    for (const u of units) sendAlongRoute(w, u, 'R1');
    let worst = 0;
    let arrivedTick = -1;
    for (let t = 0; t < secondsToTicks(40); t++) {
      stepWorld(w);
      worst = Math.max(worst, maxOverlap(units));
      if (arrivedTick < 0 && units.every(inGateArea)) arrivedTick = w.tick;
    }
    console.log(
      `R1 march: all 30 in the gate area after ${(arrivedTick * 0.05).toFixed(1)} s, max overlap ${(worst * 100).toFixed(1)} % of radius`,
    );
    expect(arrivedTick).toBeGreaterThan(0);
    expect(worst).toBeLessThanOrEqual(0.3);
  });

  it('applies moat and forest speed multipliers', () => {
    const run = (x: number, z: number) => {
      const w = newWorld();
      const u = spawnUnit(w, 'swordsman', 'ATT', x, z);
      // Straight line west; measure the distance covered in 1 s.
      orderMove(w, u, x - 20, z);
      for (let t = 0; t < 20; t++) stepWorld(w);
      return x - u.pos.x;
    };
    const plain = run(240.5, 128.5);
    expect(plain).toBeCloseTo(3.2, 1);
    const moat = run(71.5, 128.5); // west moat cells x 66..71
    expect(moat / plain).toBeCloseTo(0.4, 1);
    const forest = run(20.5, 200.5);
    expect(forest / plain).toBeGreaterThan(0.7);
    expect(forest / plain).toBeLessThan(0.8);
  });

  it('slow reduces speed and stun stops movement', () => {
    const w = newWorld();
    const a = spawnUnit(w, 'swordsman', 'ATT', 240.5, 120.5);
    const b = spawnUnit(w, 'swordsman', 'ATT', 240.5, 136.5);
    orderMove(w, a, 220.5, 120.5);
    orderMove(w, b, 220.5, 136.5);
    applyStatus(a.statuses, 'slow', w.tick, 40, 0.5);
    for (let t = 0; t < 20; t++) stepWorld(w);
    expect(240.5 - a.pos.x).toBeCloseTo(1.6, 1);
    expect(240.5 - b.pos.x).toBeCloseTo(3.2, 1);
    applyStatus(b.statuses, 'stun', w.tick, 20);
    const x = b.pos.x;
    for (let t = 0; t < 10; t++) stepWorld(w);
    expect(b.pos.x).toBe(x);
  });

  it('uses stairs: a DEF unit walks from the courtyard onto the wall-walk', () => {
    const w = newWorld();
    const u = spawnUnit(w, 'footman', 'DEF', 140.5, 110.5);
    expect(orderMove(w, u, 150.5, 100.5, 1)).toBe(true);
    for (let t = 0; t < secondsToTicks(20) && u.layer === 0; t++) stepWorld(w);
    for (let t = 0; t < secondsToTicks(10); t++) stepWorld(w);
    expect(u.layer).toBe(1);
    expect(u.pos.y).toBeCloseTo(8);
    expect(Math.hypot(u.pos.x - 150.5, u.pos.z - 100.5)).toBeLessThan(1.5);
  });

  it('ATT units use a capacity-limited link one per second onto layer 1', () => {
    const w = newWorld(11);
    const nav = w.nav;
    const foot = nav.node(0, 65, 128);
    const top = nav.node(1, 72, 128);
    nav.addLink(foot, top, 'stairs', { attOnly: true, capacityPerSec: 1 });
    const units = spawnBlock(w, 5, 58, 126);
    for (const u of units) expect(orderMove(w, u, 72.5, 120.5, 1)).toBe(true);
    const arrivals: number[] = [];
    const arrivalTicks: number[] = [];
    for (let t = 0; t < secondsToTicks(30); t++) {
      stepWorld(w);
      for (const u of units) {
        if (u.layer === 1 && !arrivals.includes(u.id)) {
          arrivals.push(u.id);
          arrivalTicks.push(w.tick);
        }
      }
    }
    expect(arrivals.length).toBe(5);
    for (let i = 1; i < arrivalTicks.length; i++) {
      expect(arrivalTicks[i]! - arrivalTicks[i - 1]!).toBeGreaterThanOrEqual(secondsToTicks(1));
    }
    for (const u of units) expect(u.pos.y).toBeCloseTo(8);
    // A DEF unit cannot path over the attacker-only link.
    const d = spawnUnit(w, 'footman', 'DEF', 60.5, 120.5);
    expect(orderMove(w, d, 72.5, 120.5, 1)).toBe(true); // via the courtyard stairs instead
    expect(d.move.path!.some((n) => n === top)).toBe(false);
  });

  it('never moves a unit into a blocked cell', () => {
    const w = newWorld(5);
    const units = spawnBlock(w, 18, 160, 120);
    for (const u of units) followCoreFlow(u);
    for (let t = 0; t < secondsToTicks(10); t++) {
      stepWorld(w);
      for (const u of units) {
        const node = w.nav.nodeAt(u.layer, u.pos.x, u.pos.z);
        expect(w.nav.isOpen(node, 'ATT')).toBe(true);
      }
    }
  });
});
