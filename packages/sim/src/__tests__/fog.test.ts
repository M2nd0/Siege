import { describe, expect, it } from 'vitest';
import { CellFlag, ViewFlag, type EntityId, type PlayerView } from '@siege/shared';
import { createMatch, type Match } from '../match/match';
import { destroyStructure } from '../structures/structures';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity, UnitEntity } from '../world/entities';
import { setPhase } from './helpers';

const ATT = 0;
const DEF = 1;

function battle(): Match {
  const m = createMatch({ seed: 21, firstAttacker: 0, humanWaves: true });
  m.start();
  return m;
}

const has = (v: PlayerView, id: EntityId) => v.entities.some((e) => e.id === id);
const get = (v: PlayerView, id: EntityId) => v.entities.find((e) => e.id === id);

function place(m: Match, structureType: 'spikes' | 'arrowTower', x: number, z: number) {
  const r = m.applyCommand(DEF, { t: 'place', structureType, cell: { x, z }, rot: 0 });
  expect(r.ok).toBe(true);
  return m.world.entities.get(r.ok ? r.id! : (0 as EntityId)) as StructureEntity;
}

/** A passive ATT scout (no attack) at a position. */
function scout(m: Match, x: number, z: number): UnitEntity {
  const u = spawnUnit(m.world, 'swordsman', 'ATT', x, z);
  u.attack = null;
  return u;
}

function steps(m: Match, n: number): void {
  for (let i = 0; i < n; i++) m.step();
}

describe('fog of war and viewFor (TECH_PLAN §5.10)', () => {
  it('a hidden trap is absent from the ATT view until revealed, then stays (last known)', () => {
    const m = battle();
    const trap = place(m, 'spikes', 165, 112); // Z_FOREGATE
    setPhase(m, 'BATTLE');
    steps(m, 4);
    expect(has(m.viewFor(ATT), trap.id)).toBe(false);
    expect(has(m.viewFor(DEF), trap.id)).toBe(true);
    // In ATT vision but no ATT unit within 4 m: still hidden.
    const u = scout(m, 166, 124);
    steps(m, 4);
    expect(m.world.vis.isVisible('ATT', trap.pos.x, trap.pos.z)).toBe(true);
    expect(has(m.viewFor(ATT), trap.id)).toBe(false);
    // Within 4 m: revealed.
    u.pos.z = 116;
    steps(m, 4);
    expect(has(m.viewFor(ATT), trap.id)).toBe(true);
    // Out of vision again: still shown, as last-known state.
    u.alive = false;
    steps(m, 4);
    const v = get(m.viewFor(ATT), trap.id);
    expect(v).toBeDefined();
    expect(v!.flags & ViewFlag.LAST_KNOWN).toBeTruthy();
  });

  it('towers on Z_WALL are always visible; ground towers only once revealed', () => {
    const m = battle();
    const wallTower = place(m, 'arrowTower', 70, 86); // NW bastion
    const groundTower = place(m, 'arrowTower', 165, 112);
    setPhase(m, 'BATTLE');
    steps(m, 4);
    const v = m.viewFor(ATT);
    expect(has(v, wallTower.id)).toBe(true);
    expect(has(v, groundTower.id)).toBe(false);
    // Map structures and the core are always visible with their HP.
    expect(get(v, m.world.coreId)?.hp).toBe(m.world.entities.get(m.world.coreId)!.hp);
    const u = scout(m, 172, 112);
    steps(m, 4);
    expect(has(m.viewFor(ATT), groundTower.id)).toBe(true);
    // Destroyed while unseen: ATT keeps the last-known record until it sees the spot again.
    u.alive = false;
    steps(m, 4);
    destroyStructure(m.world, groundTower, 'ATT', 'melee');
    steps(m, 4);
    expect(get(m.viewFor(ATT), groundTower.id)!.flags & ViewFlag.LAST_KNOWN).toBeTruthy();
    scout(m, 172, 112);
    steps(m, 4);
    expect(has(m.viewFor(ATT), groundTower.id)).toBe(false);
  });

  it('enemy units are visible only while in vision', () => {
    const m = battle();
    setPhase(m, 'BATTLE');
    const guard = spawnUnit(m.world, 'footman', 'DEF', 112, 128);
    guard.attack = null;
    const far = scout(m, 230, 230);
    steps(m, 4);
    expect(has(m.viewFor(ATT), guard.id)).toBe(false);
    expect(has(m.viewFor(DEF), far.id)).toBe(false);
    expect(has(m.viewFor(ATT), far.id)).toBe(true);
    // Inside the outer wall DEF has permanent vision.
    const inside = scout(m, 105, 120);
    steps(m, 4);
    expect(has(m.viewFor(DEF), inside.id)).toBe(true);
    expect(has(m.viewFor(ATT), guard.id)).toBe(true); // the scout sees it (18 m)
  });

  it('a sniper in the forest is absent from the DEF view', () => {
    const m = battle();
    setPhase(m, 'BATTLE');
    const map = m.world.map;
    const N = map.size;
    let fx = -1;
    let fz = -1;
    for (let z = 20; z < N - 20 && fx < 0; z++) {
      for (let x = 20; x < N - 20; x++) {
        if (
          map.cellFlags[z * N + x]! & CellFlag.FOREST &&
          map.cellFlags[z * N + x + 1]! & CellFlag.FOREST
        ) {
          fx = x + 0.5;
          fz = z + 0.5;
          break;
        }
      }
    }
    expect(fx).toBeGreaterThan(0);
    const sniper = spawnUnit(m.world, 'sniper', 'ATT', fx, fz);
    sniper.attack = null;
    const sword = scout(m, fx + 1, fz);
    const guard = spawnUnit(m.world, 'footman', 'DEF', fx + 4, fz);
    guard.attack = null;
    steps(m, 8);
    const dv = m.viewFor(DEF);
    expect(has(dv, sword.id)).toBe(true);
    expect(has(dv, sniper.id)).toBe(false);
    const own = get(m.viewFor(ATT), sniper.id);
    expect(own!.flags & ViewFlag.INVISIBLE).toBeTruthy();
  });

  it('underground units are absent from the DEF view unless the tunnel is detected', () => {
    const m = battle();
    setPhase(m, 'BATTLE');
    const units = [
      spawnUnit(m.world, 'sapper', 'ATT', 141.5, 229.5),
      spawnUnit(m.world, 'swordsman', 'ATT', 142.5, 229.5),
    ];
    expect(
      m.applyCommand(ATT, { t: 'sendWave', unitIds: units.map((u) => u.id), route: 'R3' }).ok,
    ).toBe(true);
    let n = 0;
    while (!units.every((u) => u.underground) && n++ < 2000) m.step();
    expect(units.every((u) => u.underground)).toBe(true);
    steps(m, 4);
    const dv = m.viewFor(DEF);
    for (const u of units) expect(has(dv, u.id)).toBe(false);
    expect(dv.tunnel).toBeNull();
    const av = m.viewFor(ATT);
    for (const u of units) expect(get(av, u.id)!.flags & ViewFlag.UNDERGROUND).toBeTruthy();
    expect(av.tunnel).not.toBeNull();
    m.world.tunnel.detected = true;
    const dv2 = m.viewFor(DEF);
    for (const u of units) expect(has(dv2, u.id)).toBe(true);
    expect(dv2.tunnel).not.toBeNull();
    expect(dv2.tunnel?.path).toBeUndefined();
  });

  it('the view carries only the viewer’s fog grid and side data', () => {
    const m = battle();
    const av = m.viewFor(ATT);
    const dv = m.viewFor(DEF);
    expect(av.side).toBe('ATT');
    expect(dv.side).toBe('DEF');
    expect(av.fog).toEqual(m.world.vis.vis.ATT);
    expect(dv.fog).toEqual(m.world.vis.vis.DEF);
    expect(av.fogDim * av.fogDim).toBe(av.fog.length);
    expect(av.gold).toBe(800);
    expect(dv.gold).toBe(900);
    expect(av.abilities).not.toBeNull();
    expect(dv.abilities).toBeNull();
  });
});
