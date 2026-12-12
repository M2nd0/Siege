import { describe, expect, it } from 'vitest';
import { drainEvents, type World } from '../world/world';
import { stepWorld } from '../world/step';
import { stateHash } from '../world/hash';
import { spawnUnit } from '../units/spawn';
import { sendAlongRoute } from '../units/orders';
import { secondsToTicks, TICK_DT } from '../time';
import { newWorld } from './helpers';

/** Spawns a mixed skirmish at seeded positions and runs `ticks` ticks. */
function scenario(seed: number, ticks: number): World {
  const w = newWorld(seed);
  for (let i = 0; i < 20; i++) {
    const u = spawnUnit(
      w,
      i % 3 === 0 ? 'archer' : 'swordsman',
      'ATT',
      w.rng.range(170, 180),
      w.rng.range(118, 138),
    );
    sendAlongRoute(w, u, 'R1');
  }
  for (let i = 0; i < 12; i++) {
    spawnUnit(
      w,
      i % 2 ? 'crossbowman' : 'footman',
      'DEF',
      w.rng.range(160, 166),
      w.rng.range(120, 136),
    );
  }
  for (let t = 0; t < ticks; t++) stepWorld(w);
  return w;
}

describe('world model', () => {
  it('runs at a fixed 20 Hz tick', () => {
    expect(TICK_DT).toBe(0.05);
    expect(secondsToTicks(1)).toBe(20);
    expect(secondsToTicks(180)).toBe(3600);
  });

  it('creates the map structures as DEF entities with increasing ids', () => {
    const w = newWorld();
    const ids = [...w.entities.keys()];
    expect(ids.length).toBe(78 + 1 + 22 + 1 + 1);
    ids.forEach((id, i) => expect(id).toBe(i + 1));
    for (const e of w.entities.values()) expect(e.side).toBe('DEF');
  });

  it('100 ticks with the same seed give an identical state hash', () => {
    const a = scenario(42, 100);
    const b = scenario(42, 100);
    expect(a.tick).toBe(100);
    expect(stateHash(a)).toBe(stateHash(b));
    const c = scenario(43, 100);
    expect(stateHash(c)).not.toBe(stateHash(a));
  });

  it('queues events and drains them once', () => {
    const w = scenario(7, 200);
    const events = drainEvents(w);
    expect(events.some((e) => e.t === 'attack')).toBe(true);
    expect(events.some((e) => e.t === 'damage')).toBe(true);
    expect(drainEvents(w)).toEqual([]);
  });

  it('never reuses entity ids', () => {
    const w = scenario(9, 300);
    const seen = new Set<number>();
    const before = w.ids.peek();
    const u = spawnUnit(w, 'swordsman', 'ATT', 240, 128);
    expect(u.id).toBe(before);
    for (const id of w.entities.keys()) {
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });
});
