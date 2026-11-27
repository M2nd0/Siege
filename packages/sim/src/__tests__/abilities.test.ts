import { describe, expect, it } from 'vitest';
import { ABILITIES } from '@siege/shared';
import { castAbility, loadoutOf, pickAbilities } from '../abilities/abilities';
import { hitSourceOf } from '../combat/attack';
import { finalDamage } from '../combat/damage';
import { hasStatus } from '../combat/status';
import { placeStructure } from '../structures/build';
import { orderHold } from '../units/orders';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { mapStructure, newWorld, run } from './helpers';

function rich(): World {
  const w = newWorld(31);
  w.economy.ATT.gold = 100000;
  w.economy.DEF.gold = 100000;
  return w;
}

describe('fantasy abilities (TECH_PLAN §6.5)', () => {
  it('loadout: default Fire Rain + Summon Troll; picked in PREP; others are rejected', () => {
    const w = rich();
    expect(loadoutOf(w)).toEqual(['fireRain', 'summonTroll']);
    const seg = mapStructure(w, 'outer_east_8');
    expect(castAbility(w, 'freezeWall', seg.pos, seg.id)).toEqual({
      ok: false,
      reason: 'not_in_loadout',
    });
    expect(pickAbilities(w, 'freezeWall', 'fireRain')).toEqual({ ok: false, reason: 'phase' });
    w.phase = 'PREP';
    expect(pickAbilities(w, 'fireRain', 'fireRain').ok).toBe(false);
    expect(pickAbilities(w, 'freezeWall', 'fireRain').ok).toBe(true);
    w.phase = 'BATTLE';
    expect(castAbility(w, 'summonTroll', { x: 200, z: 128 })).toEqual({
      ok: false,
      reason: 'not_in_loadout',
    });
    expect(castAbility(w, 'freezeWall', seg.pos, seg.id).ok).toBe(true);
  });

  it('fire rain: 3 s telegraph, then 4 s of 40 dps to units and 20 dps to structures in r8', () => {
    const w = rich();
    const foot = spawnUnit(w, 'footman', 'DEF', 120.5, 100.5);
    orderHold(foot);
    foot.attack = null;
    const r = placeStructure(w, 'arrowTower', 123, 99);
    const tower = w.entities.get(r.ok ? r.id! : (0 as never)) as StructureEntity;
    const g = w.economy.ATT.gold;
    expect(castAbility(w, 'fireRain', { x: 121, z: 101 }).ok).toBe(true); // castle cell
    expect(w.economy.ATT.gold).toBe(g - ABILITIES.fireRain.cost);
    run(w, secondsToTicks(3) - 1);
    expect(foot.hp).toBe(150);
    run(w, secondsToTicks(4) + 2);
    expect(foot.alive).toBe(false); // 4 s × 40 dps = 160 > 150 HP
    expect(tower.hp).toBeCloseTo(600 - 80, 0);
    expect(castAbility(w, 'fireRain', { x: 121, z: 101 })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
    run(w, secondsToTicks(ABILITIES.fireRain.cooldown));
    expect(castAbility(w, 'fireRain', { x: 121, z: 101 }).ok).toBe(true);
  });

  it('fire rain needs ATT vision outside the castle', () => {
    const w = rich();
    expect(castAbility(w, 'fireRain', { x: 168, z: 128 })).toEqual({
      ok: false,
      reason: 'no_vision',
    });
    spawnUnit(w, 'swordsman', 'ATT', 175, 128);
    run(w, 5);
    expect(castAbility(w, 'fireRain', { x: 168, z: 128 }).ok).toBe(true);
  });

  it('freeze wall: +100 % damage on nearby segments for 8 s, stuns DEF on them, disables towers', () => {
    const w = rich();
    w.phase = 'PREP';
    pickAbilities(w, 'freezeWall', 'summonTroll');
    w.phase = 'BATTLE';
    const seg = mapStructure(w, 'outer_north_8');
    const near = mapStructure(w, 'outer_north_9');
    const far = mapStructure(w, 'outer_north_14');
    const r = placeStructure(w, 'listeningPost', 104, 88);
    expect(r.ok).toBe(true);
    const tw = placeStructure(w, 'arrowTower', 149, 86); // NE bastion, far away
    expect(tw.ok).toBe(true);
    const guard = spawnUnit(w, 'crossbowman', 'DEF', seg.pos.x, 89, 1);
    const sw = hitSourceOf(w, spawnUnit(w, 'swordsman', 'ATT', 200, 200));
    expect(castAbility(w, 'freezeWall', seg.pos, seg.id).ok).toBe(true);
    expect(finalDamage(w, seg, sw)).toBeCloseTo(14);
    expect(finalDamage(w, near, sw)).toBeCloseTo(14);
    expect(finalDamage(w, far, sw)).toBeCloseTo(7);
    expect(hasStatus(guard.statuses, 'stun', w.tick)).toBe(true);
    expect(hasStatus(guard.statuses, 'stun', w.tick + secondsToTicks(3))).toBe(false);
    run(w, secondsToTicks(8));
    expect(finalDamage(w, seg, sw)).toBeCloseTo(7);
    expect(castAbility(w, 'freezeWall', seg.pos, 0)).toEqual({ ok: false, reason: 'cooldown' });
  });

  it('freeze wall disables DEF towers within 6 m for 8 s', () => {
    const w = rich();
    w.phase = 'PREP';
    pickAbilities(w, 'freezeWall', 'fireRain');
    w.phase = 'BATTLE';
    const seg = mapStructure(w, 'outer_north_0'); // next to the NW bastion
    const r = placeStructure(w, 'arrowTower', 70, 86);
    const tower = w.entities.get(r.ok ? r.id! : (0 as never)) as StructureEntity;
    const target = spawnUnit(w, 'ram', 'ATT', 70, 70);
    orderHold(target);
    expect(castAbility(w, 'freezeWall', seg.pos, seg.id).ok).toBe(true);
    const ev = run(w, secondsToTicks(7.5));
    expect(ev.some((e) => e.t === 'attack' && e.id === tower.id)).toBe(false);
    const ev2 = run(w, secondsToTicks(2));
    expect(ev2.some((e) => e.t === 'attack' && e.id === tower.id)).toBe(true);
  });

  it('summon troll: in ATT vision outside the outer wall; joins as an idle unit', () => {
    const w = rich();
    expect(castAbility(w, 'summonTroll', { x: 120, z: 100 })).toEqual({
      ok: false,
      reason: 'point',
    });
    expect(castAbility(w, 'summonTroll', { x: 168, z: 128 })).toEqual({
      ok: false,
      reason: 'point',
    }); // no vision
    spawnUnit(w, 'swordsman', 'ATT', 236, 128);
    run(w, 5);
    const r = castAbility(w, 'summonTroll', { x: 240, z: 128 });
    expect(r.ok).toBe(true);
    const troll = w.entities.get(r.ok ? r.id! : (0 as never)) as UnitEntity;
    expect(troll.type).toBe('troll');
    expect(troll.waveId).toBe(0);
    expect(troll.move.mode).toBe('idle');
    expect(castAbility(w, 'summonTroll', { x: 240, z: 128 })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
  });
});
