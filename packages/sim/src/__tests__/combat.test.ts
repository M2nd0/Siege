import { describe, expect, it } from 'vitest';
import { COMBAT, UNIT_STATS } from '@siege/shared';
import { secondsToTicks } from '../time';
import { stepWorld } from '../world/step';
import { drainEvents, type World } from '../world/world';
import type { SimEvent } from '../world/events';
import { spawnUnit } from '../units/spawn';
import { orderHold, orderMove } from '../units/orders';
import { orderAttackTarget } from '../units/orderQueue';
import { applyStatus, hasStatus, statusA } from '../combat/status';
import { applyImpulse } from '../combat/knockback';
import { finalDamage } from '../combat/damage';
import { mapStructure, newWorld } from './helpers';

function run(w: World, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    stepWorld(w);
    for (const e of drainEvents(w)) out.push(Object.assign(e, { tick: w.tick - 1 }));
  }
  return out;
}

type Timed = SimEvent & { tick: number };

describe('generic combat', () => {
  it('melee kill time matches the hit count × interval + wind-up (±1 tick)', () => {
    const w = newWorld();
    const att = spawnUnit(w, 'swordsman', 'ATT', 200.5, 128.5);
    const def = spawnUnit(w, 'footman', 'DEF', 201.5, 128.5);
    def.attack = null; // passive dummy
    orderHold(att);
    const ev = run(w, secondsToTicks(20)) as Timed[];
    const first = ev.find((e) => e.t === 'attack' && e.id === att.id)!;
    const death = ev.find((e) => e.t === 'death' && e.id === def.id)!;
    expect(first).toBeDefined();
    expect(death).toBeDefined();
    const s = UNIT_STATS.swordsman;
    const hits = Math.ceil(UNIT_STATS.footman.hp / s.damage);
    const expected = secondsToTicks((hits - 1) * s.interval + COMBAT.meleeWindup);
    expect(Math.abs(death.tick - first.tick - expected)).toBeLessThanOrEqual(1);
    // HP / DPS sanity: within one attack interval of the continuous estimate.
    expect((death.tick - first.tick) * 0.05).toBeGreaterThan(
      UNIT_STATS.footman.hp / s.damage - s.interval,
    );
    expect(death.t === 'death' && death.killerSide).toBe('ATT');
  });

  it('a projectile hits a moving target', () => {
    const w = newWorld();
    const archer = spawnUnit(w, 'archer', 'ATT', 200.5, 120.5);
    orderHold(archer);
    const runner = spawnUnit(w, 'footman', 'DEF', 182.5, 110.5);
    runner.attack = null;
    orderMove(w, runner, 182.5, 150.5);
    const ev = run(w, secondsToTicks(6)) as Timed[];
    const shots = ev.filter((e) => e.t === 'attack' && e.id === archer.id);
    const hits = ev.filter((e) => e.t === 'damage' && e.id === runner.id);
    expect(shots.length).toBeGreaterThanOrEqual(2);
    // Every arrow fired before the last 1 s has landed on the runner.
    const landed = shots.filter((s) => s.tick < w.tick - 20).length;
    expect(hits.length).toBeGreaterThanOrEqual(landed);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.t === 'damage' && hits[0]!.amount).toBe(UNIT_STATS.archer.damage);
  });

  it('a projectile stops at the first enemy in its path', () => {
    const w = newWorld();
    const archer = spawnUnit(w, 'archer', 'ATT', 200.5, 128.5);
    orderHold(archer);
    const target = spawnUnit(w, 'footman', 'DEF', 185.5, 128.5);
    const blocker = spawnUnit(w, 'footman', 'DEF', 192.5, 128.5);
    target.attack = null;
    blocker.attack = null;
    archer.combat.targetId = target.id;
    archer.combat.forced = true;
    const ev = run(w, secondsToTicks(1.5));
    expect(ev.some((e) => e.t === 'damage' && e.id === blocker.id)).toBe(true);
    expect(ev.some((e) => e.t === 'damage' && e.id === target.id)).toBe(false);
  });

  it('applies the damage formula: armor, vs-type and status multipliers', () => {
    const w = newWorld();
    const t = spawnUnit(w, 'footman', 'DEF', 100, 100);
    const src = {
      id: 0 as const,
      side: 'ATT' as const,
      damage: 100,
      vsStructures: 0.5,
      vsUnits: 1,
      x: 0,
      z: 0,
    };
    expect(finalDamage(w, t, src)).toBe(100);
    t.armor = 0.3;
    expect(finalDamage(w, t, src)).toBeCloseTo(70);
    applyStatus(t.statuses, 'vulnerable', w.tick, 20, 1);
    expect(finalDamage(w, t, src)).toBeCloseTo(140);
    const wall = [...w.entities.values()].find(
      (e) => e.kind === 'Structure' && e.type === 'map_wall',
    )!;
    expect(finalDamage(w, wall as never, src)).toBe(50);
  });

  it('slow and stun apply, the strongest wins and re-application refreshes the duration', () => {
    const w = newWorld();
    const u = spawnUnit(w, 'swordsman', 'ATT', 100, 100);
    applyStatus(u.statuses, 'slow', 0, 60, 0.4);
    expect(statusA(u.statuses, 'slow', 30)).toBe(0.4);
    applyStatus(u.statuses, 'slow', 30, 60, 0.4); // refresh to tick 90
    expect(statusA(u.statuses, 'slow', 80)).toBe(0.4);
    applyStatus(u.statuses, 'slow', 30, 200, 0.2); // weaker, longer
    applyStatus(u.statuses, 'slow', 30, 20, 0.6); // stronger, shorter
    expect(statusA(u.statuses, 'slow', 40)).toBe(0.6);
    expect(statusA(u.statuses, 'slow', 60)).toBe(0.4);
    expect(statusA(u.statuses, 'slow', 100)).toBe(0.2);
    expect(statusA(u.statuses, 'slow', 300)).toBe(0);

    applyStatus(u.statuses, 'stun', 0, 30);
    expect(hasStatus(u.statuses, 'stun', 29)).toBe(true);
    expect(hasStatus(u.statuses, 'stun', 30)).toBe(false);
    applyStatus(u.statuses, 'stun', 20, 30); // refresh
    expect(hasStatus(u.statuses, 'stun', 45)).toBe(true);
  });

  it('a stunned unit does not attack and its pending wind-up is cancelled', () => {
    const w = newWorld();
    const att = spawnUnit(w, 'swordsman', 'ATT', 200.5, 128.5);
    const def = spawnUnit(w, 'footman', 'DEF', 201.5, 128.5);
    def.attack = null;
    orderHold(att);
    applyStatus(att.statuses, 'stun', 0, secondsToTicks(2));
    const ev = run(w, secondsToTicks(2));
    expect(ev.some((e) => e.t === 'damage')).toBe(false);
    const ev2 = run(w, secondsToTicks(1));
    expect(ev2.some((e) => e.t === 'damage' && e.id === def.id)).toBe(true);
  });

  it('knockback displaces the unit over 0.3 s and emits an event; siege machines are immune', () => {
    const w = newWorld();
    const u = spawnUnit(w, 'swordsman', 'ATT', 200.5, 128.5);
    expect(applyImpulse(w, u, 1, 0, 3)).toBe(true);
    const ev = drainEvents(w);
    expect(ev).toContainEqual({ t: 'knockback', id: u.id, dirX: 1, dirZ: 0, meters: 3 });
    run(w, secondsToTicks(COMBAT.knockbackDuration));
    expect(u.pos.x - 200.5).toBeCloseTo(3, 1);
    expect(u.knock === null || w.tick >= u.knock.untilTick).toBe(true);
    const ram = spawnUnit(w, 'ram', 'ATT', 210.5, 128.5);
    expect(applyImpulse(w, ram, 1, 0, 3)).toBe(false);
    expect(drainEvents(w).some((e) => e.t === 'knockback')).toBe(false);
  });

  it('burn deals damage over time and death events carry an impulse', () => {
    const w = newWorld();
    const att = spawnUnit(w, 'swordsman', 'ATT', 200.5, 128.5);
    const def = spawnUnit(w, 'footman', 'DEF', 205.5, 128.5);
    def.attack = null;
    att.attack = null;
    applyStatus(def.statuses, 'burn', 0, secondsToTicks(5), 15, 0, att.id);
    run(w, secondsToTicks(2));
    expect(def.hp).toBeCloseTo(150 - 30, 5);
    const ev = run(w, secondsToTicks(10));
    expect(def.alive).toBe(true); // 5 s × 15 dps = 75 < 150
    expect(ev.some((e) => e.t === 'death')).toBe(false);
    def.hp = 5;
    applyStatus(def.statuses, 'burn', w.tick, 40, 15, 0, att.id);
    const ev2 = run(w, 20);
    const death = ev2.find((e) => e.t === 'death' && e.id === def.id);
    expect(death && death.t === 'death' && death.cause).toBe('burn');
    expect(death && death.t === 'death' && death.killerSide).toBe('ATT');
  });

  it('catapult stones are ballistic and damage an area with the units multiplier', () => {
    const w = newWorld();
    const cat = spawnUnit(w, 'catapult', 'ATT', 190.5, 128.5);
    orderHold(cat);
    const gate = mapStructure(w, 'outer_gate');
    const a = spawnUnit(w, 'footman', 'DEF', gate.rect.x1 + 1, 127.5);
    const b = spawnUnit(w, 'footman', 'DEF', gate.rect.x1 + 1, 128.5);
    a.attack = null;
    b.attack = null;
    orderHold(a);
    orderHold(b);
    // Line of sight: a held ATT spotter gives vision of the gate (catapult sight 14 m < range).
    const spot = spawnUnit(w, 'swordsman', 'ATT', gate.rect.x1 + 6, 134.5);
    spot.attack = null;
    orderHold(spot);
    // Catapults attack structures only (DECISIONS P6); the stone splashes nearby units.
    orderAttackTarget(w, cat, gate.id);
    const ev = run(w, secondsToTicks(COMBAT.stoneFlightTime + 1));
    const dmg = ev.filter((e) => e.t === 'damage' && e.id !== gate.id);
    expect(dmg.map((e) => e.t === 'damage' && e.id).sort()).toEqual([a.id, b.id].sort());
    for (const e of dmg)
      expect(e.t === 'damage' && e.amount).toBe(UNIT_STATS.catapult.damage * 0.5);
    expect(ev.some((e) => e.t === 'damage' && e.id === gate.id)).toBe(true);
  });

  it('melee units engage enemies in aggro range and chase them', () => {
    const w = newWorld();
    const att = spawnUnit(w, 'swordsman', 'ATT', 200.5, 128.5);
    const def = spawnUnit(w, 'footman', 'DEF', 206.5, 128.5); // within 1.6 + 6 m
    def.attack = null;
    run(w, secondsToTicks(3));
    expect(att.combat.targetId).toBe(def.id);
    expect(def.hp).toBeLessThan(def.maxHp);
  });
});
