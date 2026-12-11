import { describe, expect, it } from 'vitest';
import { useLegacyBuildTimes } from './legacyBuild';
import {
  BUILDING_TYPES,
  BUILDINGS,
  CellFlag,
  ECONOMY,
  GLOBAL,
  UNIT_STATS,
  Zone,
  footprintRect,
  type BuildingType,
  type EntityId,
  type Side,
} from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { incomeOf } from '../economy/economy';
import { cancelQueued, processQueues, queuedAt, queuedCount } from '../economy/queue';
import { createMatch } from '../match/match';
import { checkPlacement, placeStructure, sellStructure } from '../structures/build';
import { buyUnits } from '../waves/waves';
import { secondsToTicks } from '../time';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { finishQueues, mapStructure, newWorld, run } from './helpers';

const ZONES = {
  ATT_BASE: Zone.ATT_BASE,
  ATT_FORWARD: Zone.ATT_FORWARD,
  ATT_BELT: Zone.ATT_BELT,
  FOREGATE: Zone.FOREGATE,
  COURTYARD: Zone.COURTYARD,
  CORE: Zone.CORE,
} as const;

/** First anchor whose size×size footprint lies wholly in `zone` on free, plain ground. */
function anchorIn(w: World, zone: number, size: number): { x: number; z: number } | null {
  const N = w.map.size;
  const bad = CellFlag.STAIR | CellFlag.CELLAR_EXIT;
  for (let z = 0; z + size <= N; z++) {
    for (let x = 0; x + size <= N; x++) {
      let fits = true;
      for (let dz = 0; dz < size && fits; dz++) {
        for (let dx = 0; dx < size && fits; dx++) {
          const c = (z + dz) * N + x + dx;
          fits =
            (w.map.zones[c]! & zone) !== 0 &&
            (w.map.cellFlags[c]! & bad) === 0 &&
            w.nav.walkable[c] === 1 &&
            w.nav.structAt[c] === 0;
        }
      }
      if (fits) return { x, z };
    }
  }
  return null;
}

function place(w: World, type: BuildingType, side: Side): StructureEntity {
  const d = BUILDINGS[type];
  const zone = (Object.values(ZONES) as number[]).find((z) => (d.zones & z) !== 0)!;
  // Skip anchors already taken by earlier buildings of the test.
  const N = w.map.size;
  for (let z = 0; z + d.footprint[1] <= N; z++) {
    for (let x = 0; x + d.footprint[0] <= N; x++) {
      const c = z * N + x;
      if (!(w.map.zones[c]! & zone)) continue;
      if (!checkPlacement(w, type, x, z, 0).ok) continue;
      const r = placeStructure(w, type, x, z, 0, side);
      expect(r).toMatchObject({ ok: true });
      return w.entities.get((r as { id: EntityId }).id) as StructureEntity;
    }
  }
  throw new Error(`no anchor for ${type}`);
}

useLegacyBuildTimes();

describe('C1-3 attacker zones and building placement (v1.1 §3.2, §4, §5)', () => {
  it('base zone is cleared of trees and avoids the hill; forward zone is forest/slopes', () => {
    const w = newWorld();
    const N = w.map.size;
    const at = (x: number, z: number) => w.map.zones[z * N + x]!;
    expect(at(244, 100) & Zone.ATT_BASE).not.toBe(0);
    expect(at(220, 128) & Zone.ATT_BASE).not.toBe(0); // route corridors are buildable (no clearance)
    expect(at(200, 128) & Zone.ATT_BASE).toBe(0); // west of the base zone
    expect(at(186, 180) & Zone.ATT_FORWARD).not.toBe(0); // forest east of the castle
    expect(at(200, 72) & Zone.ATT_FORWARD).toBe(0); // hill top (10 m)
    let base = 0;
    for (let c = 0; c < N * N; c++) {
      if (w.map.zones[c]! & Zone.ATT_BASE) {
        base++;
        expect(w.map.cellFlags[c]! & CellFlag.FOREST).toBe(0);
        expect(w.map.zones[c]! & Zone.ATT_FORWARD).toBe(0);
      }
    }
    expect(base).toBeGreaterThan(500);
  });

  it('every new building is valid exactly in its own zones', () => {
    const w = newWorld();
    for (const [name, zone] of Object.entries(ZONES)) {
      for (const size of [4, 6]) {
        const a = anchorIn(w, zone, size);
        expect(a, `${name} ${size}`).not.toBeNull();
        for (const t of BUILDING_TYPES) {
          if (BUILDINGS[t].footprint[0] !== size) continue;
          const res = checkPlacement(w, t, a!.x, a!.z, 0);
          const allowed = (BUILDINGS[t].zones & zone) !== 0;
          expect(res.ok, `${t} in ${name}`).toBe(allowed);
          if (!allowed) expect(res).toMatchObject({ reason: 'zone' });
        }
      }
    }
  });

  it('side, start-building, limit and OVERTIME rules', () => {
    const w = newWorld();
    w.phase = 'PREP';
    const base = anchorIn(w, Zone.ATT_BASE, 4)!;
    const yard = anchorIn(w, Zone.COURTYARD, 4)!;
    expect(placeStructure(w, 'supplyCamp', base.x, base.z, 0, 'DEF')).toEqual({
      ok: false,
      reason: 'side',
    });
    expect(placeStructure(w, 'treasury', yard.x, yard.z, 0, 'ATT')).toEqual({
      ok: false,
      reason: 'side',
    });
    expect(placeStructure(w, 'arrowTower', yard.x, yard.z, 0, 'ATT')).toEqual({
      ok: false,
      reason: 'side',
    });
    expect(placeStructure(w, 'warCamp', base.x, base.z, 0, 'ATT')).toEqual({
      ok: false,
      reason: 'side',
    });
    w.economy.ATT.gold = 1e6;
    for (let i = 0; i < BUILDINGS.supplyCamp.limit; i++) place(w, 'supplyCamp', 'ATT');
    const a = anchorIn(w, Zone.ATT_BASE, 4)!;
    expect(placeStructure(w, 'supplyCamp', a.x, a.z, 0, 'ATT')).toEqual({
      ok: false,
      reason: 'limit',
    });
    w.phase = 'OVERTIME';
    expect(placeStructure(w, 'armory', a.x, a.z, 0, 'ATT')).toEqual({
      ok: false,
      reason: 'overtime',
    });
  });
});

describe('C1-4 construction sites (v1.1 §3.4)', () => {
  it('PREP placement is instant', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.ATT.gold = 1000;
    const s = place(w, 'supplyCamp', 'ATT');
    expect(s.construction).toBeNull();
    expect(s.hp).toBe(s.maxHp);
    expect(w.economy.ATT.gold).toBe(1000 - BUILDINGS.supplyCamp.cost);
  });

  it('BATTLE placement: 25 % → 100 % HP over the build time, works only when finished', () => {
    const w = newWorld();
    w.economy.ATT.gold = 1000;
    const s = place(w, 'supplyCamp', 'ATT');
    expect(w.economy.ATT.gold).toBe(1000 - BUILDINGS.supplyCamp.cost); // paid on placement
    expect(s.hp).toBeCloseTo(s.maxHp * 0.25);
    expect(incomeOf(w, 'ATT')).toBe(ECONOMY.passiveIncome.ATT);
    const ticks = secondsToTicks(BUILDINGS.supplyCamp.buildSeconds);
    run(w, ticks / 2);
    expect(s.hp / s.maxHp).toBeCloseTo(0.625, 1);
    expect(s.construction).not.toBeNull();
    expect(incomeOf(w, 'ATT')).toBe(ECONOMY.passiveIncome.ATT);
    const ev = run(w, ticks / 2);
    expect(s.construction).toBeNull();
    expect(s.hp).toBeCloseTo(s.maxHp);
    expect(ev.some((e) => e.t === 'building_done' && e.id === s.id)).toBe(true);
    expect(incomeOf(w, 'ATT')).toBe(ECONOMY.passiveIncome.ATT + BUILDINGS.supplyCamp.income);
  });

  it('damage does not slow construction; a site at 0 HP is destroyed with no refund', () => {
    const w = newWorld();
    w.economy.ATT.gold = 1000;
    const s = place(w, 'armory', 'ATT');
    const end = s.construction!.endTick;
    applyDamage(w, s, 100, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    expect(s.construction!.endTick).toBe(end);
    const gold = w.economy.ATT.gold;
    applyDamage(w, s, s.hp, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    run(w, 1);
    expect(s.alive).toBe(false);
    expect(w.economy.ATT.gold).toBeLessThanOrEqual(gold + 1);
  });

  it('sell: 100 % in PREP, 50 % in BATTLE, not within 5 s of damage', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.DEF.gold = 1000;
    const a = place(w, 'treasury', 'DEF');
    expect(sellStructure(w, a.id, 'DEF')).toMatchObject({ ok: true });
    expect(w.economy.DEF.gold).toBe(1000);
    const b = place(w, 'treasury', 'DEF');
    w.phase = 'BATTLE';
    applyDamage(w, b, 10, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(sellStructure(w, b.id, 'DEF')).toEqual({ ok: false, reason: 'under_attack' });
    run(w, secondsToTicks(ECONOMY.sellBlockedAfterHit));
    const gold = w.economy.DEF.gold;
    expect(sellStructure(w, b.id, 'DEF')).toMatchObject({ ok: true });
    expect(w.economy.DEF.gold).toBe(gold + BUILDINGS.treasury.cost / 2);
    expect(sellStructure(w, b.id, 'ATT')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('DEF towers and walls still cannot be sold in BATTLE', () => {
    const w = newWorld();
    w.phase = 'PREP';
    const r = placeStructure(w, 'woodWall', 165, 112, 0);
    w.phase = 'BATTLE';
    expect(sellStructure(w, (r as { id: EntityId }).id)).toEqual({ ok: false, reason: 'phase' });
  });
});

describe('C1-5 economy buildings, limits, bounties, start values (v1.1 §3)', () => {
  it('income with 1, 2, 3 Supply Camps follows income × 0.85^(k−1)', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.ATT.gold = 1e5;
    const base = ECONOMY.passiveIncome.ATT;
    const inc = BUILDINGS.supplyCamp.income;
    let expected = base;
    for (let k = 1; k <= 3; k++) {
      place(w, 'supplyCamp', 'ATT');
      expected += inc * 0.85 ** (k - 1);
      expect(incomeOf(w, 'ATT')).toBeCloseTo(expected, 9);
    }
    expect(incomeOf(w, 'ATT')).toBeCloseTo(2 + 6 + 5.1 + 4.335, 9);
  });

  it('gold accrues from the current income', () => {
    const w = newWorld();
    w.economy.DEF.gold = 1e4;
    w.phase = 'PREP';
    place(w, 'market', 'DEF');
    w.phase = 'BATTLE';
    const g0 = w.economy.DEF.gold;
    run(w, secondsToTicks(10));
    expect(w.economy.DEF.gold - g0).toBe((ECONOMY.passiveIncome.DEF + 6) * 10);
  });

  it('limits are enforced per side and type', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.DEF.gold = 1e5;
    for (let i = 0; i < BUILDINGS.market.limit; i++) place(w, 'market', 'DEF');
    const a = anchorIn(w, Zone.FOREGATE, 4)!;
    expect(placeStructure(w, 'market', a.x, a.z, 0, 'DEF')).toEqual({
      ok: false,
      reason: 'limit',
    });
  });

  it('bounties: 60 g for a DEF economy building, 40 g for any ATT building', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.DEF.gold = 1e4;
    w.economy.ATT.gold = 1e4;
    const market = place(w, 'market', 'DEF');
    const armory = place(w, 'armory', 'ATT');
    w.phase = 'BATTLE';
    const att = w.economy.ATT.gold;
    const def = w.economy.DEF.gold;
    applyDamage(w, market, 1e6, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    applyDamage(w, armory, 1e6, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    expect(w.economy.ATT.gold - att).toBe(ECONOMY.economyBuildingBounty);
    expect(w.economy.DEF.gold - def).toBe(ECONOMY.attBuildingBounty);
  });

  it('start budgets and passive income (§3.1) and the reported income', () => {
    const m = createMatch({ seed: 1, firstAttacker: 0 });
    m.start();
    expect(m.world.economy.ATT.gold).toBe(600);
    expect(m.world.economy.DEF.gold).toBe(900);
    expect(m.viewFor(0).income).toBe(2);
    expect(m.viewFor(1).income).toBe(1);
  });
});

describe('C1-6 purchase queue (v1.1 §3.3)', () => {
  const sword = UNIT_STATS.swordsman.cost;

  it('a unit is paid when production starts and spawns after 1 s', () => {
    const w = newWorld();
    w.economy.ATT.gold = sword;
    const r = buyUnits(w, 'swordsman', 1);
    expect(r).toMatchObject({ ok: true, queued: 1, ids: [] });
    processQueues(w);
    expect(w.economy.ATT.gold).toBe(0);
    expect(queuedCount(w, 'ATT')).toBe(1);
    const ticks = secondsToTicks(ECONOMY.unitProduceSeconds);
    const start = w.tick;
    w.tick = start + ticks - 1;
    processQueues(w);
    expect(queuedCount(w, 'ATT')).toBe(1);
    w.tick = start + ticks;
    processQueues(w);
    expect(queuedCount(w, 'ATT')).toBe(0);
    expect(finishQueues(w)).toEqual([]);
  });

  it('units of one building are made one at a time, 1 s each', () => {
    const w = newWorld();
    w.economy.ATT.gold = 100000;
    expect(buyUnits(w, 'swordsman', 3)).toMatchObject({ ok: true, queued: 3 });
    const start = w.tick;
    finishQueues(w);
    expect(w.tick - start).toBe(3 * (secondsToTicks(ECONOMY.unitProduceSeconds) + 1));
  });

  it('without gold the order waits and is made in FIFO order when gold arrives', () => {
    const w = newWorld();
    w.economy.ATT.gold = 0;
    expect(buyUnits(w, 'swordsman', 2)).toMatchObject({ ok: true, ids: [], queued: 2 });
    expect(buyUnits(w, 'archer', 1)).toMatchObject({ ok: true, queued: 1 });
    expect(queuedCount(w, 'ATT')).toBe(3);
    w.economy.ATT.gold = sword;
    processQueues(w);
    expect(queuedAt(w, 'ATT', 0).map((q) => q.unitType)).toEqual([
      'swordsman',
      'swordsman',
      'archer',
    ]);
    expect(w.economy.ATT.gold).toBe(0);
    expect(queuedAt(w, 'ATT', 0)[0]!.endTick).toBeGreaterThan(0);
    w.economy.ATT.gold = 100000;
    expect(finishQueues(w).length).toBe(3);
  });

  it('cancelling a unit already in production refunds it', () => {
    const w = newWorld();
    w.economy.ATT.gold = sword;
    buyUnits(w, 'swordsman', 1);
    processQueues(w);
    expect(w.economy.ATT.gold).toBe(0);
    expect(cancelQueued(w, 'ATT', 0, 'swordsman')).toEqual({ ok: true });
    expect(w.economy.ATT.gold).toBe(sword);
  });

  it('the queue has no length limit (only the population cap); cancel is free', () => {
    const w = newWorld();
    w.economy.ATT.gold = 0;
    const r = buyUnits(w, 'swordsman', 12);
    expect(r).toMatchObject({ ok: true, queued: 12 });
    expect(buyUnits(w, 'swordsman', 1)).toMatchObject({ ok: true, queued: 1 });
    expect(cancelQueued(w, 'ATT', 0, 'swordsman')).toEqual({ ok: true });
    expect(queuedCount(w, 'ATT')).toBe(12);
    expect(w.economy.ATT.gold).toBe(0);
    expect(cancelQueued(w, 'ATT', 0, 'archer')).toEqual({ ok: false, reason: 'not_found' });
    expect(cancelQueued(w, 'DEF', 0)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('units are bought at a production building; its queue is cleared when it is destroyed', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.ATT.gold = BUILDINGS.armory.cost;
    const armory = place(w, 'armory', 'ATT');
    w.phase = 'BATTLE';
    w.economy.ATT.gold = 0;
    expect(buyUnits(w, 'swordsman', 3, armory.id)).toMatchObject({ ok: true, queued: 3 });
    expect(queuedAt(w, 'ATT', armory.id).length).toBe(3);
    applyDamage(w, armory, 1e6, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    expect(queuedAt(w, 'ATT', armory.id).length).toBe(0);
    expect(buyUnits(w, 'swordsman', 1, armory.id)).toEqual({ ok: false, reason: 'spawn' });
  });

  it('a unit bought at a building spawns next to it', () => {
    const w = newWorld();
    w.phase = 'PREP';
    w.economy.ATT.gold = 1000;
    const armory = place(w, 'armory', 'ATT');
    buyUnits(w, 'swordsman', 1, armory.id);
    const u = w.entities.get(finishQueues(w)[0]!)!;
    expect(Math.hypot(u.pos.x - armory.pos.x, u.pos.z - armory.pos.z)).toBeLessThan(8);
  });

  it('a construction site cannot be a spawn building', () => {
    const w = newWorld();
    w.economy.ATT.gold = 1000;
    const armory = place(w, 'armory', 'ATT');
    expect(buyUnits(w, 'swordsman', 1, armory.id)).toEqual({ ok: false, reason: 'spawn' });
  });
});

describe('C1-7 phase timings and breach bonus (v1.1 §2)', () => {
  it('PREP 90 s, BATTLE 600 s, first breach +120 s once', () => {
    const m = createMatch({ seed: 6, firstAttacker: 0 });
    m.start();
    expect(m.phaseTicksLeft).toBe(secondsToTicks(90));
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    while (m.phase === 'COUNTDOWN') m.step();
    expect(m.phase).toBe('BATTLE');
    expect(m.phaseTicksLeft).toBe(secondsToTicks(600));
    const left = m.phaseTicksLeft;
    const seg = [...m.world.entities.values()].find(
      (e) => e.kind === 'Structure' && e.type === 'map_wall' && e.wallWalk && e.alive,
    ) as StructureEntity;
    applyDamage(m.world, seg, 1e6, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    m.step();
    expect(m.phaseTicksLeft).toBe(left - 1 + secondsToTicks(GLOBAL.breachBonusSeconds));
    expect(GLOBAL.breachBonusSeconds).toBe(120);
    const gate = mapStructure(m.world, 'outer_gate');
    applyDamage(m.world, gate, gate.hp, { id: 0, side: 'ATT', x: 0, z: 0 }, 'other');
    const before = m.phaseTicksLeft;
    m.step();
    expect(m.phaseTicksLeft).toBe(before - 1);
  });

  it('a footprint helper covers buildings', () => {
    expect(footprintRect('siegeWorkshop', 10, 10, 1)).toEqual({ x0: 10, z0: 10, x1: 16, z1: 16 });
  });
});
