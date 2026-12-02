import { describe, expect, it } from 'vitest';
import { GLOBAL } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { applyWorldCommand } from '../match/commands';
import { createMatch } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { bannersFor } from '../waves/banner';
import { newWorld, mapStructure, run, runUntil, setPhase } from './helpers';
import { secondsToTicks } from '../time';
import type { World } from '../world/world';

const move = (w: World, ids: number[], x: number, z: number) =>
  applyWorldCommand(w, 0, 'ATT', {
    t: 'order',
    unitIds: ids as never,
    kind: 'move',
    point: { x, z },
  });

describe('human commanders without waves (DECISIONS "No human waves")', () => {
  it('rejects wave commands from human players, bots may use them', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const at = m.world.map.def.attackerSpawn;
    const u = spawnUnit(m.world, 'swordsman', 'ATT', at.x, at.z);
    expect(m.applyCommand(0, { t: 'sendWave', unitIds: [u.id], route: 'R1' })).toEqual({
      ok: false,
      reason: 'bot_only',
    });
    expect(
      m.applyCommand(0, {
        t: 'saveTemplate',
        slot: 0,
        template: { units: { swordsman: 1 }, route: 'R1', target: 'core' },
      }).ok,
    ).toBe(false);
    expect(m.applyCommand(0, { t: 'wheel', option: 'sendTemplate1' }).ok).toBe(false);
    // Buying and ordering still work.
    expect(m.applyCommand(0, { t: 'buyUnits', unitType: 'swordsman', count: 1 }).ok).toBe(true);
  });

  it('a ladder bearer ordered to an outer wall segment builds a ladder there', () => {
    const w = newWorld(3);
    const R = w.map.def.outerWall.rect;
    const b = spawnUnit(w, 'ladderBearer', 'ATT', R.x0 - 14.5, 120.5);
    expect(move(w, [b.id], R.x0, 120.5).ok).toBe(true);
    expect(b.wv.stage).toBe('ladder');
    const ladders = () =>
      [...w.entities.values()].filter((e) => e.kind === 'Structure' && e.type === 'ladder');
    runUntil(w, () => ladders().length > 0, secondsToTicks(30));
    expect(ladders().length).toBe(1);
    expect(b.wv.stage).toBe('route');
  });

  it('a sapper ordered to the tunnel entrance goes underground and digs', () => {
    const w = newWorld(5);
    const entry = w.map.def.tunnelPath[0]!;
    const s = spawnUnit(w, 'sapper', 'ATT', entry.x + 6, entry.z + 4);
    const sw = spawnUnit(w, 'swordsman', 'ATT', entry.x + 7, entry.z + 4);
    expect(move(w, [s.id, sw.id], entry.x, entry.z).ok).toBe(true);
    expect(s.wv.stage).toBe('dig');
    // Before the tunnel exists, only sappers take the tunnel task.
    expect(sw.wv.stage).toBe('route');
    runUntil(w, () => !!s.underground, secondsToTicks(20));
    expect(s.underground).not.toBeNull();
    run(w, secondsToTicks(2));
    expect(w.tunnel.head).toBeGreaterThan(0);
  });

  it('DEF sees the incoming banner for an ordered group approaching its vision', () => {
    const w = newWorld(2);
    const units = [0, 1, 2].map((i) => spawnUnit(w, 'swordsman', 'ATT', 200.5, 126.5 + i));
    const gate = mapStructure(w, 'outer_gate');
    expect(
      move(
        w,
        units.map((u) => u.id),
        gate.rect.x1 + 2,
        128.5,
      ).ok,
    ).toBe(true);
    let incoming = false;
    for (let i = 0; i < secondsToTicks(40) && !incoming; i++) {
      incoming = run(w, 1).some((e) => e.t === 'wave_incoming');
    }
    expect(incoming).toBe(true);
    expect(bannersFor(w).length).toBe(1);
  });
});

describe('battle time (DECISIONS "Battle time")', () => {
  it('the first outer wall / main gate breach adds 3 min once per round', () => {
    const m = createMatch({ seed: 6, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    m.step();
    const left = m.phaseTicksLeft;
    const gate = mapStructure(m.world, 'outer_gate');
    applyDamage(m.world, gate, gate.hp, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    m.step();
    const ev = m.drainEvents();
    expect(ev.some((e) => e.t === 'battle_extended')).toBe(true);
    expect(m.phaseTicksLeft).toBe(left - 1 + secondsToTicks(GLOBAL.breachBonusSeconds));
    const inner = mapStructure(m.world, 'inner_gate');
    applyDamage(m.world, inner, inner.hp, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    const seg = [...m.world.entities.values()].find(
      (e) => e.kind === 'Structure' && e.type === 'map_wall' && e.wallWalk && e.alive,
    )!;
    applyDamage(m.world, seg as never, 1e6, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    const before = m.phaseTicksLeft;
    m.step();
    expect(m.phaseTicksLeft).toBe(before - 1);
  });
});

describe('line of sight (DECISIONS "LOS")', () => {
  it('an unseen enemy in range is not auto-targeted', () => {
    const w = newWorld(7);
    // Archer range 22 m, ATT sight 18 m: a guard 20 m away is in range but unseen.
    const cb = spawnUnit(w, 'archer', 'ATT', 240.5, 108.5);
    const guard = spawnUnit(w, 'footman', 'DEF', 240.5, 129.5);
    guard.attack = null;
    const ev = run(w, 20);
    expect(w.vis.isVisible('ATT', guard.pos.x, guard.pos.z)).toBe(false);
    expect(ev.some((e) => e.t === 'attack' && e.id === cb.id)).toBe(false);
    expect(cb.combat.targetId).toBe(0);
  });
});

describe('line of sight: control case', () => {
  it('the same guard inside sight is targeted', () => {
    const w = newWorld(7);
    const a = spawnUnit(w, 'archer', 'ATT', 240.5, 108.5);
    const guard = spawnUnit(w, 'footman', 'DEF', 240.5, 123.5);
    guard.attack = null;
    run(w, 20);
    expect(a.combat.targetId).toBe(guard.id);
  });
});
