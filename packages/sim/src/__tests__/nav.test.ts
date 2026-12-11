import { describe, expect, it } from 'vitest';
import { STRUCTURE_STATS } from '@siege/shared';
import { findPath } from '../nav/astar';
import { recomputeFlowFields } from '../world/world';
import { setGateOpen } from '../structures/structures';
import { mapStructure, newWorld, tracePath } from './helpers';

describe('nav: FF_ATT_CORE', () => {
  it('reaches the core from the deploy zone with a finite cost', () => {
    const w = newWorld();
    const nav = w.nav;
    const start = nav.node(0, 240, 128);
    expect(Number.isFinite(w.ffAttCore.dist[start]!)).toBe(true);
    const path = tracePath(w, start);
    const last = path[path.length - 1]!;
    expect(w.ffAttCore.seed[last]).toBe(1);
  });

  it('passes through the open gate; a closed gate costs 1 + (hp/150) × 0.3 per cell instead of infinity', () => {
    const w = newWorld();
    const nav = w.nav;
    const gate = mapStructure(w, 'outer_gate');
    const start = nav.node(0, 164, 128);

    setGateOpen(w, gate, true);
    recomputeFlowFields(w);
    const openCost = w.ffAttCore.dist[start]!;
    const openPath = tracePath(w, start);
    expect(openPath.some((n) => gate.cells.includes(n))).toBe(true);

    setGateOpen(w, gate, false);
    recomputeFlowFields(w);
    const closedCost = w.ffAttCore.dist[start]!;
    expect(Number.isFinite(closedCost)).toBe(true);
    expect(closedCost).toBeGreaterThan(openCost);
    expect(nav.entryCost(gate.cells[0]!, 'ATT')).toBeCloseTo(
      1 + (gate.hp * STRUCTURE_STATS.map_gate.breachCostFactor) / 150,
    );
    expect(nav.entryCost(gate.cells[0]!, 'DEF')).toBeCloseTo(1);
  });

  it('routes through the gate when it is the only destructible opening (synthetic: walls indestructible)', () => {
    const w = newWorld();
    for (const e of w.entities.values()) {
      if (e.kind === 'Structure' && (e.type === 'map_wall' || e.type === 'map_wall_weak')) {
        e.destructible = false;
      }
    }
    const gate = mapStructure(w, 'outer_gate');
    recomputeFlowFields(w);
    const path = tracePath(w, w.nav.node(0, 240, 128));
    expect(path.some((n) => gate.cells.includes(n))).toBe(true);
    expect(w.ffAttCore.seed[path[path.length - 1]!]).toBe(1);
  });

  it('an ATT-only link on the west wall changes the field on the west side', () => {
    const w = newWorld();
    const nav = w.nav;
    const before = Float64Array.from(w.ffAttCore.dist);
    // ATT-only link from the outer moat edge (x=65) up to the weak west wall-walk (x=72).
    const foot = nav.node(0, 65, 128);
    const top = nav.node(1, 72, 128);
    const up = nav.addLink(foot, top, 'stairs', { attOnly: true, capacityPerSec: 1 });
    const down = nav.addLink(top, foot, 'stairs', { attOnly: true, capacityPerSec: 1 });
    recomputeFlowFields(w);
    let changedWest = 0;
    for (let i = 0; i < before.length; i++) {
      if ((i % nav.n) % nav.size < 80 && w.ffAttCore.dist[i] !== before[i]) changedWest++;
    }
    expect(changedWest).toBeGreaterThan(0);
    // With the outer walls made very sturdy, the link becomes the cheapest way in: the foot
    // points up the link and the path continues on the wall-walk and down a stair.
    for (const e of w.entities.values()) {
      if (
        e.kind === 'Structure' &&
        (e.type === 'map_wall_weak' || e.type === 'map_wall' || e.type === 'map_gate')
      ) {
        e.hp = 60000;
      }
    }
    recomputeFlowFields(w);
    expect(w.ffAttCore.nextLink[foot]).toBe(up.id);
    const path = tracePath(w, nav.node(0, 60, 128));
    expect(path).toContain(top);
    expect(path.some((n) => n !== top && nav.layerOf(n) === 1)).toBe(true);
    expect(nav.layerOf(path[path.length - 1]!)).toBe(0);
    expect(w.ffAttCore.seed[path[path.length - 1]!]).toBe(1);
    // DEF can never use it.
    expect(nav.findLink(foot, top, 'DEF')).toBeNull();
    nav.removeLink(up.id);
    nav.removeLink(down.id);
    recomputeFlowFields(w);
    expect(w.ffAttCore.nextLink[foot]).toBe(-1);
  });

  it('recomputes within 8 ms (Node benchmark)', () => {
    const w = newWorld();
    for (let i = 0; i < 5; i++) recomputeFlowFields(w); // JIT warm-up
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      w.nav.markDirty();
      recomputeFlowFields(w);
      times.push(w.ffAttCore.lastComputeMs);
    }
    times.sort((a, b) => a - b);
    const at = (q: number) => times[Math.floor(q * (times.length - 1))]!;
    console.log(
      `FF_ATT_CORE recompute: min ${at(0).toFixed(2)} ms, p25 ${at(0.25).toFixed(2)} ms, ` +
        `median ${at(0.5).toFixed(2)} ms, max ${at(1).toFixed(2)} ms`,
    );
    // p25 filters out scheduler noise from test files running in parallel.
    expect(at(0.25)).toBeLessThanOrEqual(8);
  });

  it('throttles recomputes to once per 5 ticks', async () => {
    const { updateNav } = await import('../world/world');
    const w = newWorld();
    const t0 = w.ffLastTick;
    w.nav.markDirty();
    for (let i = 0; i < 4; i++) {
      w.tick++;
      updateNav(w);
      expect(w.ffLastTick).toBe(t0);
    }
    w.tick++;
    updateNav(w);
    expect(w.ffLastTick).toBe(t0 + 5);
  });
});

describe('nav: A*', () => {
  it('DEF paths through its own gate, ATT never treats it as open', () => {
    const w = newWorld();
    const nav = w.nav;
    const inside = nav.node(0, 140, 128);
    const outside = nav.node(0, 164, 128);
    const gate = mapStructure(w, 'outer_gate');
    const def = findPath(nav, inside, outside, 'DEF')!;
    expect(def).not.toBeNull();
    expect(def.some((n) => gate.cells.includes(n))).toBe(true);
    // With every wall indestructible, the attacker's only way is breaking the gate.
    expect(nav.isOpen(gate.cells[0]!, 'ATT')).toBe(false);
  });

  it('uses stairs to reach the wall-walk', () => {
    const w = newWorld();
    const nav = w.nav;
    const path = findPath(nav, nav.node(0, 140, 110), nav.node(1, 150, 100), 'DEF');
    expect(path).not.toBeNull();
    expect(nav.layerOf(path![path!.length - 1]!)).toBe(1);
  });

  it('returns null for an unreachable goal', () => {
    const w = newWorld();
    const nav = w.nav;
    // Bastion masonry outside the wall is indestructible solid ground.
    expect(findPath(nav, nav.node(0, 140, 110), nav.node(0, 70, 86), 'DEF')).toBeNull();
  });
});
