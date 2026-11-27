import { describe, expect, it } from 'vitest';
import { STRUCTURE_STATS, type BuiltStructureType } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { statusA } from '../combat/status';
import { attackRange } from '../combat/targeting';
import { placeStructure, upgradeStructure } from '../structures/build';
import { buyGuards, callReinforcements } from '../units/guards';
import { orderHold } from '../units/orders';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { newWorld, run } from './helpers';

function rich(seed = 1): World {
  const w = newWorld(seed);
  w.economy.DEF.gold = 100000;
  return w;
}

function place(w: World, type: BuiltStructureType, x: number, z: number, rot = 0): StructureEntity {
  const r = placeStructure(w, type, x, z, rot);
  if (!r.ok) throw new Error(`place ${type} at ${x},${z}: ${r.reason}`);
  return w.entities.get(r.id!) as StructureEntity;
}

function dummy(w: World, type: UnitEntity['type'], x: number, z: number): UnitEntity {
  const u = spawnUnit(
    w,
    type,
    type === 'footman' || type === 'crossbowman' || type === 'priest' ? 'DEF' : 'ATT',
    x,
    z,
  );
  orderHold(u);
  u.attack = null;
  return u;
}

describe('defender structures and guards (TECH_PLAN §5.5, §6.4)', () => {
  it('arrow tower prefers infantry over siege; +4 m range on the wall-walk', () => {
    const w = rich();
    const t = place(w, 'arrowTower', 165, 112);
    const ram = dummy(w, 'ram', 180, 113.5);
    const sw = dummy(w, 'swordsman', 190, 113.5);
    run(w, 10);
    expect(t.turret!.targetId).toBe(sw.id);
    expect(ram.hp).toBe(ram.maxHp);
    // Range: ground 28 m, wall-walk (bastion) 32 m; a target 30 m away.
    const w2 = rich();
    const ground = place(w2, 'arrowTower', 165, 112);
    const wall = place(w2, 'arrowTower', 150, 86);
    expect(wall.layer).toBe(1);
    const a = dummy(w2, 'swordsman', 168 + 30.45, 113.5);
    const b = dummy(w2, 'swordsman', 153 + 30.45, 87.5);
    run(w2, 10);
    expect(ground.turret!.targetId).toBe(0);
    expect(wall.turret!.targetId).toBe(b.id);
    expect(a.hp).toBe(a.maxHp);
  });

  it('ballista prefers siege machines and deals ×2 to them', () => {
    const w = rich();
    const t = place(w, 'ballista', 165, 130);
    dummy(w, 'swordsman', 175, 131.5);
    const ram = dummy(w, 'ram', 190, 131.5);
    const ev = run(w, secondsToTicks(2));
    expect(t.turret!.targetId).toBe(ram.id);
    expect(ev.some((e) => e.t === 'damage' && e.id === ram.id && e.amount === 240)).toBe(true);
  });

  it('magic tower applies slow 40 % and weaken 25 % for 3 s', () => {
    const w = rich();
    place(w, 'magicTower', 165, 140);
    const u = dummy(w, 'shieldbearer', 180, 141.5);
    run(w, secondsToTicks(1.5));
    expect(statusA(u.statuses, 'slow', w.tick)).toBeCloseTo(0.4);
    expect(statusA(u.statuses, 'weaken', w.tick)).toBeCloseTo(0.25);
  });

  it('listening post: placeable on the wall, hidden from ATT, listens 30 m', () => {
    const w = rich();
    const lp = place(w, 'listeningPost', 100, 88);
    expect(lp.layer).toBe(1);
    expect(lp.hiddenFromAtt).toBe(true);
    expect(STRUCTURE_STATS.listeningPost.listenRadius).toBe(30);
  });

  it('spikes: 40 damage per unit, 4 charges, revealed once triggered', () => {
    const w = rich();
    const sp = place(w, 'spikes', 85, 100);
    expect(sp.hiddenFromAtt).toBe(true);
    for (let i = 0; i < 4; i++) {
      const u = dummy(w, 'shieldbearer', 86, 101);
      run(w, 2);
      expect(u.hp).toBe(200 - 40);
      expect(sp.revealedToAtt).toBe(true);
      u.pos.x = 95; // leave
      run(w, secondsToTicks(1.2));
    }
    expect(sp.alive).toBe(false);
  });

  it('burning oil (wall-walk only): ground units within 4 m burn at 60 dps for 4 s; reload 20 s', () => {
    const w = rich();
    expect(placeStructure(w, 'burningOil', 85, 100).ok).toBe(false);
    const oil = place(w, 'burningOil', 72, 110);
    expect(oil.layer).toBe(1);
    const troll = dummy(w, 'troll', 68.5, 110.5);
    let triggers = 0;
    for (const e of run(w, secondsToTicks(6))) if (e.t === 'trap_triggered') triggers++;
    expect(triggers).toBe(1);
    expect(troll.maxHp - troll.hp).toBeGreaterThan(235);
    expect(troll.maxHp - troll.hp).toBeLessThan(245);
    for (const e of run(w, secondsToTicks(12))) if (e.t === 'trap_triggered') triggers++;
    expect(triggers).toBe(1);
    for (const e of run(w, secondsToTicks(3))) if (e.t === 'trap_triggered') triggers++;
    expect(triggers).toBe(2);
  });

  it('ice rune: slow 60 % for 4 s, 6 charges', () => {
    const w = rich();
    const ice = place(w, 'iceRune', 85, 104);
    const u = dummy(w, 'swordsman', 86, 105);
    run(w, 2);
    expect(statusA(u.statuses, 'slow', w.tick)).toBeCloseTo(0.6);
    expect(statusA(u.statuses, 'slow', w.tick + secondsToTicks(4))).toBe(0);
    expect(ice.trap!.charges).toBe(5);
  });

  it('trapdoor: kills infantry, ignores siege machines, 3 charges', () => {
    const w = rich();
    const td = place(w, 'trapdoor', 85, 108);
    const ram = dummy(w, 'ram', 86, 109);
    run(w, 3);
    expect(ram.hp).toBe(ram.maxHp);
    expect(td.trap!.charges).toBe(3);
    ram.pos.x = 100;
    const u = dummy(w, 'swordsman', 86, 109);
    const ev = run(w, 2);
    expect(u.alive).toBe(false);
    expect(ev.some((e) => e.t === 'death' && e.id === u.id && e.cause === 'trap')).toBe(true);
    expect(td.trap!.charges).toBe(2);
  });

  it('wood wall blocks ATT and upgrades to stone for 45 g', () => {
    const w = rich();
    const ww = place(w, 'woodWall', 90, 100);
    const node = w.nav.node(0, 90, 100);
    expect(w.nav.isOpen(node, 'ATT')).toBe(false);
    expect(w.nav.isOpen(node, 'DEF')).toBe(false);
    const g = w.economy.DEF.gold;
    expect(upgradeStructure(w, ww.id, 'stone').ok).toBe(true);
    expect(w.economy.DEF.gold).toBe(g - 45);
    expect(ww.type).toBe('stoneWall');
    expect(ww.maxHp).toBe(1000);
    expect(ww.hp).toBe(1000);
    expect(upgradeStructure(w, ww.id, 'stone').ok).toBe(false);
  });

  it('stone wall: 1000 HP, destructible, ATT paths through it at a cost', () => {
    const w = rich();
    const sw = place(w, 'stoneWall', 90, 104, 1);
    expect(sw.maxHp).toBe(1000);
    expect(sw.rect).toEqual({ x0: 90, z0: 104, x1: 91, z1: 106 });
    expect(w.nav.entryCost(w.nav.node(0, 90, 104), 'ATT')).toBeCloseTo(1 + 1000 / 150);
  });

  it('built gate: DEF passes, ATT is blocked; reinforcement +50 % maxHp for 100 g', () => {
    const w = rich();
    const g = place(w, 'gate', 94, 100);
    const node = w.nav.node(0, 95, 100);
    expect(w.nav.isOpen(node, 'DEF')).toBe(true);
    expect(w.nav.isOpen(node, 'ATT')).toBe(false);
    expect(upgradeStructure(w, g.id, 'reinforce').ok).toBe(true);
    expect(g.maxHp).toBe(2250);
    expect(g.invested).toBe(250);
  });

  it('reinforcement gate: 3 footmen on call, 45 s cooldown; guards can spawn there', () => {
    const w = rich();
    const rg = place(w, 'reinforcementGate', 80, 140);
    const r = callReinforcements(w, rg.id);
    expect(r.ok && r.ids!.length).toBe(3);
    for (const id of r.ok ? r.ids! : []) {
      const u = w.entities.get(id) as UnitEntity;
      expect(u.type).toBe('footman');
      expect(Math.hypot(u.pos.x - rg.pos.x, u.pos.z - rg.pos.z)).toBeLessThan(8);
    }
    expect(callReinforcements(w, rg.id)).toEqual({ ok: false, reason: 'cooldown' });
    run(w, secondsToTicks(45));
    expect(callReinforcements(w, rg.id).ok).toBe(true);
    expect(buyGuards(w, 'crossbowman', 2, rg.id).ok).toBe(true);
  });

  it('guards: limit 40, crossbowman +5 m on the wall-walk, priest heals 12 HP/s', () => {
    const w = rich();
    expect(buyGuards(w, 'footman', 41).ok).toBe(false);
    expect(buyGuards(w, 'footman', 2).ok).toBe(true);
    const cb = spawnUnit(w, 'crossbowman', 'DEF', 100.5, 89, 1);
    expect(attackRange(cb)).toBe(30);
    const hurt = dummy(w, 'footman', 90, 130);
    dummy(w, 'priest', 93, 130);
    applyDamage(w, hurt, 60, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    run(w, secondsToTicks(2));
    expect(hurt.hp).toBeCloseTo(90 + 24, 0);
  });
});
