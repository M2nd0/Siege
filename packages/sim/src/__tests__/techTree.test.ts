import { describe, expect, it } from 'vitest';
import { useLegacyBuildTimes } from './legacyBuild';
import {
  BUILDINGS,
  ECONOMY,
  SnapshotBuilder,
  decodeSnapshot,
  encodeSnapshot,
  unsnapEntity,
  UNIT_STATS,
  type EntityId,
} from '@siege/shared';
import { castAbility, pickAbilities } from '../abilities/abilities';
import { applyDamage } from '../combat/damage';
import { processQueues, queuedCount } from '../economy/queue';
import { finishedBuildingTypes, isUnlocked } from '../economy/tech';
import { createMatch } from '../match/match';
import { placeStructure, upgradeStructure } from '../structures/build';
import { buyGuards } from '../units/guards';
import { buyUnits } from '../waves/waves';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { finishQueues, newWorld, placeNear, run, setPhase } from './helpers';
import { secondsToTicks } from '../time';

/** World with the v1.1 tech tree on (start buildings + locks). */
const techWorld = (phase: World['phase'] = 'BATTLE'): World => {
  const w = newWorld(1, true);
  w.phase = phase;
  w.economy.ATT.gold = 10_000;
  w.economy.DEF.gold = 10_000;
  return w;
};

const kill = (w: World, s: StructureEntity): void => {
  applyDamage(
    w,
    s,
    s.hp + 1,
    { id: 0, side: s.side === 'ATT' ? 'DEF' : 'ATT', x: 0, z: 0 },
    'other',
  );
};

const ofType = (w: World, type: string): StructureEntity[] =>
  [...w.entities.values()].filter(
    (e): e is StructureEntity => e.kind === 'Structure' && e.alive && e.type === type,
  );

useLegacyBuildTimes();

describe('C2-1 start buildings and tech requirements (v1.1 §4)', () => {
  it('War Camp and Guardhouse are placed each round at their cells', () => {
    const m = createMatch({ seed: 2, firstAttacker: 0 });
    m.start();
    for (const t of ['warCamp', 'guardhouse'] as const) {
      const [s] = ofType(m.world, t);
      expect(s, t).toBeDefined();
      expect(s!.side).toBe(BUILDINGS[t].side);
      expect(s!.rect.x0).toBe(BUILDINGS[t].startCell!.x);
      expect(s!.rect.z0).toBe(BUILDINGS[t].startCell!.z);
      expect(s!.construction).toBeNull();
    }
    expect(ofType(m.world, 'warCamp')[0]!.destructible).toBe(false);
    expect(ofType(m.world, 'guardhouse')[0]!.destructible).toBe(true);
    expect(finishedBuildingTypes(m.world, 'ATT')).toEqual(['warCamp']);
    expect(finishedBuildingTypes(m.world, 'DEF')).toEqual(['guardhouse']);
  });

  it('start buildings unlock the basic units and structures only', () => {
    const w = techWorld();
    expect(buyUnits(w, 'swordsman', 1)).toMatchObject({ ok: true });
    for (const t of [
      'archer',
      'shieldbearer',
      'ladderBearer',
      'sniper',
      'ram',
      'siegeTower',
      'sapper',
    ])
      expect(buyUnits(w, t, 1), t).toEqual({ ok: false, reason: 'locked' });
    expect(buyGuards(w, 'footman', 1)).toMatchObject({ ok: true });
    expect(buyGuards(w, 'crossbowman', 1)).toEqual({ ok: false, reason: 'locked' });
    expect(buyGuards(w, 'priest', 1)).toEqual({ ok: false, reason: 'locked' });
    for (const t of ['ballista', 'magicTower', 'iceRune', 'stoneWall', 'gate', 'trapdoor'])
      expect(placeStructure(w, t, 120, 120, 0, 'DEF'), t).toEqual({ ok: false, reason: 'locked' });
  });

  it('a locked unit is rejected with `locked`, unlocks once its building finishes', () => {
    const w = techWorld();
    expect(buyUnits(w, 'shieldbearer', 1)).toEqual({ ok: false, reason: 'locked' });
    const armory = placeNear(w, 'armory', 'ATT', 230, 120);
    expect(armory.construction).not.toBeNull();
    expect(buyUnits(w, 'shieldbearer', 1)).toEqual({ ok: false, reason: 'locked' });
    run(w, Math.ceil(BUILDINGS.armory.buildSeconds * 20) + 2);
    expect(armory.construction).toBeNull();
    expect(buyUnits(w, 'shieldbearer', 1)).toMatchObject({ ok: true });
  });

  it('a destroyed building relocks its purchases (and drops queued items)', () => {
    const w = techWorld('PREP');
    const armory = placeNear(w, 'armory', 'ATT', 230, 120);
    expect(armory.construction).toBeNull(); // PREP: instant
    w.phase = 'BATTLE';
    w.economy.ATT.gold = 0;
    expect(buyUnits(w, 'shieldbearer', 2)).toMatchObject({ ok: true, queued: 2 });
    kill(w, armory);
    expect(buyUnits(w, 'shieldbearer', 1)).toEqual({ ok: false, reason: 'locked' });
    w.economy.ATT.gold = 10_000;
    processQueues(w);
    expect(queuedCount(w, 'ATT')).toBe(0);
    expect(
      [...w.entities.values()].some((e) => e.kind === 'Unit' && e.type === 'shieldbearer'),
    ).toBe(false);
  });

  it('buildings need their required building (Siege Workshop needs a finished Armory)', () => {
    const w = techWorld('PREP');
    const r = placeStructure(w, 'siegeWorkshop', 222, 140, 0, 'ATT');
    expect(r).toEqual({ ok: false, reason: 'locked' });
    placeNear(w, 'armory', 'ATT', 230, 120);
    placeNear(w, 'siegeWorkshop', 'ATT', 225, 140);
    expect(buyUnits(w, 'ram', 1)).toMatchObject({ ok: true });
  });

  it('structures, traps and upgrades need their unlocking building', () => {
    const w = techWorld('PREP');
    const wall = placeStructure(w, 'woodWall', 120, 126, 0, 'DEF');
    expect(wall).toMatchObject({ ok: true });
    const wallId = (wall as { id: EntityId }).id;
    expect(upgradeStructure(w, wallId, 'stone')).toEqual({ ok: false, reason: 'locked' });
    placeNear(w, 'forge', 'DEF', 110, 135);
    expect(upgradeStructure(w, wallId, 'stone')).toMatchObject({ ok: true });
    for (const t of ['ballista', 'stoneWall', 'burningOil', 'gate'] as const)
      expect(isUnlocked(w, 'DEF', t), t).toBe(true);
    expect(isUnlocked(w, 'DEF', 'magicTower')).toBe(false);
    placeNear(w, 'mageTower', 'DEF', 110, 112);
    expect(isUnlocked(w, 'DEF', 'magicTower')).toBe(true);
    expect(isUnlocked(w, 'DEF', 'iceRune')).toBe(true);
  });

  it('fantasy abilities need the Shrine', () => {
    const w = techWorld('PREP');
    expect(pickAbilities(w, 'fireRain', 'freezeWall')).toMatchObject({ ok: true });
    w.phase = 'BATTLE';
    expect(castAbility(w, 'fireRain', { x: 150, z: 128 })).toEqual({ ok: false, reason: 'locked' });
    w.phase = 'PREP';
    placeNear(w, 'archeryRange', 'ATT', 230, 140);
    placeNear(w, 'shrine', 'ATT', 230, 110);
    w.phase = 'BATTLE';
    expect(castAbility(w, 'fireRain', { x: 150, z: 128 })).toMatchObject({ ok: true });
  });
});

describe('C2-2 unit spawning at buildings (v1.1 §4)', () => {
  const unitOf = (w: World, id: EntityId): UnitEntity => w.entities.get(id) as UnitEntity;
  const dist = (u: UnitEntity, s: StructureEntity): number =>
    Math.hypot(u.pos.x - s.pos.x, u.pos.z - s.pos.z);

  it('a unit spawns at the nearest finished building that unlocks it', () => {
    const w = techWorld('PREP');
    const far = placeNear(w, 'armory', 'ATT', 212, 95);
    const near = placeNear(w, 'armory', 'ATT', 232, 138);
    expect(buyUnits(w, 'shieldbearer', 1)).toMatchObject({ ok: true });
    const u = unitOf(w, finishQueues(w)[0]!);
    expect(dist(u, near)).toBeLessThan(dist(u, far));
    expect(dist(u, near)).toBeLessThan(7);
    // Swordsmen come from the War Camp.
    const camp = ofType(w, 'warCamp')[0]!;
    expect(buyUnits(w, 'swordsman', 1)).toMatchObject({ ok: true });
    expect(dist(unitOf(w, finishQueues(w)[0]!), camp)).toBeLessThan(9);
  });

  it('a construction site is not a spawn building; an explicit building must unlock the unit', () => {
    const w = techWorld();
    const site = placeNear(w, 'armory', 'ATT', 232, 138);
    expect(buyUnits(w, 'swordsman', 1, site.id)).toEqual({ ok: false, reason: 'spawn' });
    run(w, Math.ceil(BUILDINGS.armory.buildSeconds * 20) + 2);
    expect(buyUnits(w, 'swordsman', 1, site.id)).toEqual({ ok: false, reason: 'spawn' });
    expect(buyUnits(w, 'shieldbearer', 1, site.id)).toMatchObject({ ok: true });
  });

  it('Guardhouse destroyed: footmen are bought at the core for +20 %', () => {
    const w = techWorld();
    const gh = ofType(w, 'guardhouse')[0]!;
    const cost = UNIT_STATS.footman.cost;
    let gold = w.economy.DEF.gold;
    expect(buyGuards(w, 'footman', 1)).toMatchObject({ ok: true });
    const a = finishQueues(w);
    expect(w.economy.DEF.gold).toBe(gold - cost);
    expect(dist(unitOf(w, a[0]!), gh)).toBeLessThan(5);
    kill(w, gh);
    expect(isUnlocked(w, 'DEF', 'footman')).toBe(false);
    gold = w.economy.DEF.gold;
    expect(buyGuards(w, 'footman', 1)).toMatchObject({ ok: true });
    const b = finishQueues(w);
    expect(w.economy.DEF.gold).toBe(gold - Math.round(cost * ECONOMY.guardhouseFallbackCostMult));
    const sp = w.map.def.defenderSpawn;
    const u = unitOf(w, b[0]!);
    expect(Math.hypot(u.pos.x - sp.x, u.pos.z - sp.z)).toBeLessThan(4);
    // Other Guardhouse tech stays locked.
    expect(placeStructure(w, 'arrowTower', 120, 126, 0, 'DEF')).toEqual({
      ok: false,
      reason: 'locked',
    });
  });
});

describe('C2-5 player view and snapshot carry queue, tech and construction', () => {
  it('viewFor → snapshot roundtrip', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const w = m.world;
    w.economy.ATT.gold = 1000;
    const site = placeNear(w, 'armory', 'ATT', 230, 120);
    w.economy.ATT.gold = 0;
    expect(buyUnits(w, 'swordsman', 2)).toMatchObject({ ok: true, queued: 2 });
    run(w, 20);
    const v = m.viewFor(0);
    expect(v.tech).toEqual(['warCamp']);
    expect(v.queue.map((q) => [q.buildingId, q.unitType])).toEqual([
      [0, 'swordsman'],
      [0, 'swordsman'],
    ]);
    const sv = v.entities.find((e) => e.id === site.id)!;
    expect(sv.build).toBeGreaterThan(0);
    expect(sv.build).toBeLessThan(0.2);
    expect(m.viewFor(1).queue).toEqual([]);
    expect(m.viewFor(1).tech).toEqual(['guardhouse']);
    const back = decodeSnapshot(encodeSnapshot(new SnapshotBuilder().build(v)));
    expect(back.queue).toEqual(v.queue);
    expect(back.tech).toEqual(['warCamp']);
    const bs = back.entities.map(unsnapEntity).find((e) => e.id === site.id)!;
    expect(bs.build).toBeCloseTo(sv.build!, 2);
    expect(bs.type).toBe('armory');
    run(w, secondsToTicks(BUILDINGS.armory.buildSeconds));
    const v2 = m.viewFor(0);
    expect(v2.tech).toEqual(['warCamp', 'armory']);
    expect(v2.entities.find((e) => e.id === site.id)!.build).toBeUndefined();
  });
});
