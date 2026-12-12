import { describe, expect, it } from 'vitest';
import { TUNNEL } from '@siege/shared';
import { createStructure } from '../structures/structures';
import { digSeconds, tunnelViewFor } from '../tunnel/tunnel';
import { spawnUnit } from '../units/spawn';
import { sendWave } from '../waves/waves';
import { secondsToTicks, TICK_DT } from '../time';
import type { World } from '../world/world';
import { heroStub, newWorld, run } from './helpers';

function sendTunnelWave(w: World, sappers: number, others = 2) {
  const units = [
    ...Array.from({ length: sappers }, (_, i) => spawnUnit(w, 'sapper', 'ATT', 141.5 + i, 229.5)),
    ...Array.from({ length: others }, (_, i) => spawnUnit(w, 'swordsman', 'ATT', 141.5 + i, 227.5)),
  ];
  const r = sendWave(w, { unitIds: units.map((u) => u.id), route: 'R3' });
  expect(r.ok).toBe(true);
  return units;
}

describe('tunnel (TECH_PLAN §5.6)', () => {
  it('digging takes length / (digSpeed × sappers); the wave emerges at the exit', () => {
    const w = newWorld(7);
    // The exit is random: 101 m (120,134) to 116 m (110,120) on this map.
    expect(w.tunnel.length).toBeGreaterThan(95);
    expect(w.tunnel.length).toBeLessThan(120);
    const units = sendTunnelWave(w, 2);
    let start = -1;
    let open = -1;
    for (let t = 0; t < secondsToTicks(80) && open < 0; t++) {
      const ev = run(w, 1);
      if (start < 0 && w.tunnel.started) start = w.tick;
      if (ev.some((e) => e.t === 'tunnel_open')) open = w.tick;
    }
    expect(start).toBeGreaterThan(0);
    const expected = w.tunnel.length / (TUNNEL.digSpeed * 2);
    expect(digSeconds(w.tunnel, 2)).toBeCloseTo(expected);
    expect(Math.abs((open - start) * TICK_DT - expected)).toBeLessThan(1);
    const exit = w.tunnel.path[w.tunnel.path.length - 1]!;
    const emergedAt = new Map<number, number>();
    for (let t = 0; t < secondsToTicks(3); t++) {
      run(w, 1);
      for (const u of units) {
        if (!u.underground && !emergedAt.has(u.id)) {
          emergedAt.set(u.id, Math.hypot(u.pos.x - exit.x, u.pos.z - exit.z));
        }
      }
    }
    expect(emergedAt.size).toBe(units.length);
    for (const d of emergedAt.values()) expect(d).toBeLessThan(3);
  });

  it('more than 2 sappers do not dig faster', () => {
    const w = newWorld(8);
    sendTunnelWave(w, 3, 0);
    run(w, secondsToTicks(30));
    const w2 = newWorld(8);
    sendTunnelWave(w2, 2, 0);
    run(w2, secondsToTicks(30));
    expect(w.tunnel.head).toBeCloseTo(w2.tunnel.head, 0);
  });

  it('an open tunnel is reused at speed ×0.8 without digging', () => {
    const w = newWorld(9);
    sendTunnelWave(w, 2, 0);
    run(w, secondsToTicks(60));
    expect(w.tunnel.open).toBe(true);
    run(w, secondsToTicks(8)); // cooldown
    const u = spawnUnit(w, 'swordsman', 'ATT', 141.5, 229.5);
    const s = spawnUnit(w, 'sapper', 'ATT', 142.5, 229.5);
    expect(sendWave(w, { unitIds: [u.id, s.id], route: 'R3' }).ok).toBe(true);
    let entered = -1;
    let emerged = -1;
    for (let t = 0; t < secondsToTicks(60) && emerged < 0; t++) {
      run(w, 1);
      if (entered < 0 && u.underground) entered = w.tick;
      if (entered >= 0 && !u.underground) emerged = w.tick;
    }
    const expected = w.tunnel.length / (u.speed * TUNNEL.openSpeedMult);
    expect(Math.abs((emerged - entered) * TICK_DT - expected)).toBeLessThan(0.5);
  });

  it('a listening post in range flags detection; DEF then sees the tunnel', () => {
    const w = newWorld(10);
    const N = w.map.size;
    const cells = [189 * N + 140, 189 * N + 141, 190 * N + 140, 190 * N + 141];
    createStructure(w, 'listeningPost', 'DEF', cells, { x0: 140, z0: 189, x1: 142, z1: 191 });
    sendTunnelWave(w, 2);
    let detected = -1;
    for (let t = 0; t < secondsToTicks(60) && detected < 0; t++) {
      if (run(w, 1).some((e) => e.t === 'tunnel_detected')) detected = w.tick;
    }
    expect(detected).toBeGreaterThan(0);
    expect(w.tunnel.open).toBe(false);
    const view = tunnelViewFor(w, 'DEF');
    expect(view).not.toBeNull();
    expect(view!.units.length).toBeGreaterThan(0);
  });

  it('a DEF Thief or Mage within 12 m detects it; a Knight does not', () => {
    const w = newWorld(11);
    heroStub(w, 'knight', 'DEF', 112, 152);
    sendTunnelWave(w, 2);
    run(w, secondsToTicks(30));
    expect(w.tunnel.detected).toBe(false);
    heroStub(w, 'mage', 'DEF', 112, 152);
    run(w, secondsToTicks(30));
    expect(w.tunnel.detected).toBe(true);
  });

  it('without detection the DEF view contains no tunnel data', () => {
    const w = newWorld(12);
    sendTunnelWave(w, 2);
    run(w, secondsToTicks(20));
    expect(w.tunnel.started).toBe(true);
    expect(tunnelViewFor(w, 'DEF')).toBeNull();
    expect(tunnelViewFor(w, 'ATT')).not.toBeNull();
    expect(w.units.some((u) => u.underground)).toBe(false); // not targetable
  });
});
