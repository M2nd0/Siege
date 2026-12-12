import { describe, expect, it } from 'vitest';
import { ECONOMY, WORKERS, type BuiltStructureType } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { destroyStructure } from '../structures/structures';
import {
  checkPlacement,
  moveStructure,
  placeStructure,
  sellStructure,
  upgradeStructure,
} from '../structures/build';
import { cancelRepair, startRebuild, startRepair } from '../structures/repair';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { getCore } from '../world/world';
import { secondsToTicks } from '../time';
import { mapStructure, newWorld, run } from './helpers';

const ok = (w: World, t: BuiltStructureType, x: number, z: number, rot = 0): boolean =>
  checkPlacement(w, t, x, z, rot).ok;

describe('placement (TECH_PLAN §5.2)', () => {
  it('Z_WALL: towers, listening posts and oil on the wall-walk; no ground-only types', () => {
    const w = newWorld();
    expect(ok(w, 'arrowTower', 70, 86)).toBe(true); // NW bastion
    expect(ok(w, 'magicTower', 150, 166)).toBe(true); // SE bastion
    expect(ok(w, 'listeningPost', 100, 88)).toBe(true);
    expect(ok(w, 'burningOil', 72, 110)).toBe(true);
    expect(ok(w, 'spikes', 100, 88)).toBe(false);
    expect(ok(w, 'stoneWall', 100, 88)).toBe(false);
    expect(ok(w, 'arrowTower', 100, 88)).toBe(false); // 3×3 does not fit on a 2 m wall
    expect(ok(w, 'burningOil', 85, 100)).toBe(false); // ground
    expect(ok(w, 'burningOil', 151, 128)).toBe(false); // gate: no wall-walk
  });

  it('Z_FOREGATE, Z_COURTYARD and Z_CORE accept ground structures and traps', () => {
    const w = newWorld();
    for (const t of ['arrowTower', 'spikes', 'woodWall', 'gate', 'reinforcementGate'] as const) {
      expect(ok(w, t, 165, 112)).toBe(true);
      expect(ok(w, t, 85, 100)).toBe(true);
    }
    expect(ok(w, 'arrowTower', 103, 119)).toBe(true);
    expect(ok(w, 'trapdoor', 116, 134)).toBe(true);
    expect(ok(w, 'reinforcementGate', 103, 119)).toBe(false); // not in Z_CORE
  });

  it('rejects the moat, outside zones, core clearance, the cellar exit', () => {
    const w = newWorld();
    expect(ok(w, 'spikes', 66, 128)).toBe(false); // moat
    expect(ok(w, 'spikes', 200, 200)).toBe(false); // forest
    expect(ok(w, 'spikes', 158, 108)).toBe(false); // just outside Z_FOREGATE
    expect(ok(w, 'arrowTower', 110, 125)).toBe(false); // within 3.5 m of the core
    expect(ok(w, 'spikes', 105, 133)).toBe(false); // covers the cellar exit (106,134)
    expect(ok(w, 'spikes', 98, 120)).toBe(false); // keep margin
    expect(ok(w, 'arrowTower', 255, 255)).toBe(false); // out of bounds
  });

  it('rejects footprints over structures or units, and without gold', () => {
    const w = newWorld();
    expect(placeStructure(w, 'arrowTower', 85, 100).ok).toBe(true);
    expect(checkPlacement(w, 'spikes', 86, 101, 0)).toMatchObject({ reason: 'occupied' });
    expect(placeStructure(w, 'spikes', 90, 110).ok).toBe(true);
    expect(checkPlacement(w, 'spikes', 91, 110, 0)).toMatchObject({ reason: 'occupied' });
    spawnUnit(w, 'footman', 'DEF', 120.5, 100.5);
    expect(checkPlacement(w, 'stoneWall', 120, 100, 0)).toMatchObject({ reason: 'units' });
    w.economy.DEF.gold = 10;
    expect(placeStructure(w, 'arrowTower', 130, 100)).toEqual({ ok: false, reason: 'gold' });
  });

  it('OVERTIME allows traps only; ROUND_END allows nothing', () => {
    const w = newWorld();
    w.phase = 'OVERTIME';
    expect(placeStructure(w, 'arrowTower', 85, 100)).toEqual({ ok: false, reason: 'overtime' });
    expect(placeStructure(w, 'spikes', 85, 100).ok).toBe(true);
    w.phase = 'ROUND_END';
    expect(placeStructure(w, 'spikes', 90, 100).ok).toBe(false);
  });
});

describe('sell / move (PREP only)', () => {
  it('sell refunds 100 % including upgrades; not in BATTLE', () => {
    const w = newWorld();
    w.phase = 'PREP';
    const g0 = w.economy.DEF.gold;
    const r = placeStructure(w, 'gate', 85, 100);
    const id = r.ok ? r.id! : (0 as never);
    expect(upgradeStructure(w, id, 'reinforce').ok).toBe(true);
    expect(w.economy.DEF.gold).toBe(g0 - 250);
    w.phase = 'BATTLE';
    expect(sellStructure(w, id)).toEqual({ ok: false, reason: 'phase' });
    w.phase = 'PREP';
    expect(sellStructure(w, id).ok).toBe(true);
    expect(w.economy.DEF.gold).toBe(g0);
    expect(w.economy.DEF.spent).toBe(0);
    expect(w.nav.isOpen(w.nav.node(0, 85, 100), 'ATT')).toBe(true);
    expect(sellStructure(w, mapStructure(w, 'outer_north_5').id).ok).toBe(false);
  });

  it('move relocates a structure without a gold change; invalid targets change nothing', () => {
    const w = newWorld();
    w.phase = 'PREP';
    const r = placeStructure(w, 'arrowTower', 85, 100);
    const id = r.ok ? r.id! : (0 as never);
    const s = w.entities.get(id) as StructureEntity;
    const gold = w.economy.DEF.gold;
    expect(moveStructure(w, id, 70, 86).ok).toBe(true); // onto the NW bastion
    expect(s.layer).toBe(1);
    expect(s.hiddenFromAtt).toBe(false); // towers on Z_WALL are visible
    expect(w.economy.DEF.gold).toBe(gold);
    expect(w.nav.isOpen(w.nav.node(0, 85, 100), 'ATT')).toBe(true);
    expect(moveStructure(w, id, 66, 128).ok).toBe(false);
    expect(s.rect.x0).toBe(70);
    expect(moveStructure(w, id, 71, 86).ok).toBe(true); // overlaps only itself
    w.phase = 'BATTLE';
    expect(moveStructure(w, id, 70, 86)).toEqual({ ok: false, reason: 'phase' });
  });
});

describe('repair and rebuild (TECH_PLAN §5.5, §6.2)', () => {
  it('repair heals WORKERS.repairFracPerSec of maxHp/s for 0.08 gold per HP and waits 10 s after an enemy hit', () => {
    const w = newWorld();
    const r = placeStructure(w, 'arrowTower', 85, 100);
    const t = w.entities.get(r.ok ? r.id! : (0 as never)) as StructureEntity;
    applyDamage(w, t, 300, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    const g0 = w.economy.DEF.gold;
    const rate = WORKERS.repairFracPerSec * t.maxHp; // 30 HP/s for the 600 HP tower
    expect(startRepair(w, t.id).ok).toBe(true);
    // v1.1 §6: blocked while hit within the last 10 s.
    run(w, secondsToTicks(9.9));
    expect(t.hp).toBe(300);
    run(w, secondsToTicks(1.1));
    expect(t.hp).toBeCloseTo(300 + rate * 1, 0);
    applyDamage(w, t, 10, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    const hpAfterHit = t.hp;
    run(w, secondsToTicks(9.9));
    expect(t.hp).toBeCloseTo(hpAfterHit, 0);
    run(w, secondsToTicks(10));
    expect(t.hp).toBe(600);
    expect(t.repair).toBeNull();
    // Income during 30.9 s is 1 g/s (whole gold); repaired 310 HP × 0.08 = 24.8.
    const income = Math.floor(1 * 30.9 + 1e-9);
    expect(g0 + income - w.economy.DEF.gold).toBeGreaterThanOrEqual(24);
    expect(g0 + income - w.economy.DEF.gold).toBeLessThanOrEqual(25);
  });

  it('repair stops when gold runs out; cancelRepair stops it', () => {
    const w = newWorld();
    const r = placeStructure(w, 'stoneWall', 85, 100);
    const s = w.entities.get(r.ok ? r.id! : (0 as never)) as StructureEntity;
    applyDamage(w, s, 900, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    s.lastHitTick = -1e9; // not under attack any more
    w.economy.DEF.gold = 2;
    startRepair(w, s.id);
    run(w, secondsToTicks(5));
    expect(s.repair).toBeNull();
    expect(s.hp).toBeLessThan(200);
    w.economy.DEF.gold = 1000;
    startRepair(w, s.id);
    expect(cancelRepair(w, s.id).ok).toBe(true);
    expect(s.repair).toBeNull();
  });

  it('core repair: 60 HP/s for 0.25 gold per HP', () => {
    const w = newWorld();
    const core = getCore(w);
    applyDamage(w, core, 1000, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    w.economy.DEF.gold = 1000;
    w.economy.DEF.incomeAcc = -1e9; // isolate the repair cost from income
    expect(startRepair(w, core.id).ok).toBe(true);
    run(w, secondsToTicks(2));
    expect(core.hp).toBeCloseTo(5000 + 120);
    expect(1000 - w.economy.DEF.gold).toBe(30);
  });

  it('rebuild of a map segment: blocked with an ATT unit within 4 m, then 250 g and 12 s', () => {
    const w = newWorld();
    const seg = mapStructure(w, 'outer_north_5');
    destroyStructure(w, seg, 'ATT', 'melee');
    expect(seg.rubble).toBe(true);
    const u = spawnUnit(w, 'swordsman', 'ATT', seg.pos.x, seg.rect.z0 - 3);
    u.attack = null;
    expect(startRebuild(w, seg.id)).toEqual({ ok: false, reason: 'enemy_near' });
    u.pos.z = seg.rect.z0 - 10;
    run(w, 1);
    const g = w.economy.DEF.gold;
    expect(startRebuild(w, seg.id).ok).toBe(true);
    expect(w.economy.DEF.gold).toBe(g - ECONOMY.rebuildWall.cost);
    run(w, secondsToTicks(ECONOMY.rebuildWall.seconds - 0.1));
    expect(seg.rubble).toBe(true);
    const ev = run(w, secondsToTicks(0.2));
    expect(ev.some((e) => e.t === 'rebuilt' && e.id === seg.id)).toBe(true);
    expect(seg.rubble).toBe(false);
    expect(seg.hp).toBe(seg.maxHp);
    expect(w.nav.isOpen(seg.cells[0]!, 'ATT')).toBe(false);
    expect(w.nav.walkable[w.nav.n + seg.cells[0]!]).toBe(1);
    w.phase = 'OVERTIME';
    destroyStructure(w, seg, 'ATT', 'melee');
    expect(startRebuild(w, seg.id)).toEqual({ ok: false, reason: 'phase' });
  });
});
