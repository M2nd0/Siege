import { describe, expect, it } from 'vitest';
import { spawnUnit } from '../units/spawn';
import { issueOrder, stopOrders, toggleHold } from '../units/orderQueue';
import { stepWorld } from '../world/step';
import { drainEvents } from '../world/world';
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

describe('order queue (UNIT_CONTROL v1.2 §3)', () => {
  it('one order id per group command; queue appends only with queue=true', () => {
    const w = arena();
    const us = [0, 1, 2].map((i) => spawnUnit(w, 'swordsman', 'ATT', 240 + i * 1.5, 170));
    const a = issueOrder(w, us, { kind: 'move', x: 220, z: 170 });
    const b = issueOrder(w, us, { kind: 'fight', x: 200, z: 170, queue: true });
    expect(a.ok && b.ok).toBe(true);
    expect(b.orderId).toBeGreaterThan(a.orderId!);
    for (const u of us) {
      expect(u.orders.map((o) => o.kind)).toEqual(['move', 'fight']);
      expect(u.orders[0]!.id).toBe(a.orderId);
    }
    issueOrder(w, us, { kind: 'move', x: 230, z: 170 });
    for (const u of us) expect(u.orders.length).toBe(1);
    drainEvents(w);
  });

  it('the queue is capped', () => {
    const w = arena();
    const u = spawnUnit(w, 'swordsman', 'ATT', 240, 170);
    let last = true;
    for (let i = 0; i < 40; i++)
      last = issueOrder(w, [u], { kind: 'move', x: 230, z: 170 + (i % 5), queue: true }).ok;
    expect(u.orders.length).toBeLessThanOrEqual(16);
    expect(last).toBe(false);
  });

  it('stop clears the queue and the unit stays put; hold toggles and never moves', () => {
    const w = arena();
    const u = spawnUnit(w, 'swordsman', 'ATT', 240, 170);
    issueOrder(w, [u], { kind: 'move', x: 200, z: 170 });
    for (let i = 0; i < 10; i++) stepWorld(w);
    stopOrders(w, [u]);
    expect(u.orders.length).toBe(0);
    expect(u.move.mode).toBe('idle');
    toggleHold(w, [u]);
    expect(u.move.mode).toBe('hold');
    const x = u.pos.x;
    for (let i = 0; i < 20; i++) stepWorld(w);
    expect(u.pos.x).toBe(x);
    toggleHold(w, [u]);
    expect(u.move.mode).toBe('idle');
  });

  it('a unit finishes Move then reports done in order', () => {
    const w = arena();
    const u = spawnUnit(w, 'swordsman', 'ATT', 240, 170);
    issueOrder(w, [u], { kind: 'move', x: 230, z: 170 });
    issueOrder(w, [u], { kind: 'move', x: 225, z: 170, queue: true });
    const done: number[] = [];
    for (let i = 0; i < 20 * 15 && done.length < 2; i++) {
      stepWorld(w);
      for (const ev of drainEvents(w))
        if (ev.t === 'order_result' && ev.id === u.id && ev.result === 'done')
          done.push(ev.orderId);
    }
    expect(done.length).toBe(2);
    expect(done[0]!).toBeLessThan(done[1]!);
  });
});
