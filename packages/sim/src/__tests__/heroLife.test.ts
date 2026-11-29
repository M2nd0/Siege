import { describe, expect, it } from 'vitest';
import { ECONOMY, GLOBAL, HERO, HERO_AI, type HeroClass } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { castHeroAbility, swordAttack } from '../hero/abilities';
import { heroOf, respawnSeconds } from '../hero/state';
import { createMatch } from '../match/match';
import { orderHold } from '../units/orders';
import { spawnUnit } from '../units/spawn';
import { secondsToTicks } from '../time';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { SimEvent } from '../world/events';
import { collectUnits, type World } from '../world/world';
import { heroStub, newWorld, run, setPhase } from './helpers';

const kill = (w: World, h: HeroEntity): void => {
  applyDamage(w, h, 1e9, { id: 0, side: h.side === 'ATT' ? 'DEF' : 'ATT', x: 0, z: 0 }, 'melee');
};

function guard(w: World, x: number, z: number, attack = true): UnitEntity {
  const u = spawnUnit(w, 'footman', 'DEF', x, z);
  orderHold(u);
  if (!attack) u.attack = null;
  w.units = collectUnits(w);
  w.grid.rebuild(w.units);
  return u;
}

const R_ABILITIES = new Set(['charge', 'arrowRain', 'meteor', 'smokeBomb', 'plantCharge']);

describe('hero death and respawn (TECH_PLAN §6.1, §7.1)', () => {
  it('respawn times grow 12, 14, 16, 18, 20, 20 s', () => {
    expect([1, 2, 3, 4, 5, 6].map(respawnSeconds)).toEqual([12, 14, 16, 18, 20, 20]);
    const w = newWorld();
    heroStub(w, 'knight', 'ATT', 200, 128);
    const measured: number[] = [];
    for (let i = 0; i < 6; i++) {
      const h = heroOf(w, 0)!;
      kill(w, h);
      const died = w.tick;
      while (!heroOf(w, 0)) run(w, 1);
      // It spawned during the tick just processed.
      measured.push((w.tick - 1 - died) / 20);
    }
    expect(measured).toEqual([12, 14, 16, 18, 20, 20]);
  });

  it('respawns at the side spawn point with full HP and a new id; pays the hero bounty', () => {
    const w = newWorld();
    const h = heroStub(w, 'mage', 'DEF', 140, 100);
    const gold = w.economy.ATT.gold;
    kill(w, h);
    expect(w.economy.ATT.gold).toBe(gold + ECONOMY.heroKillBounty.ATT);
    const evs = run(w, secondsToTicks(GLOBAL.respawnBase) + 1);
    const n = heroOf(w, 1)!;
    expect(n.id).not.toBe(h.id);
    expect(n).toMatchObject({ heroClass: 'mage', hp: 450, pos: { x: 112, z: 122 } });
    expect(evs).toContainEqual(
      expect.objectContaining({
        t: 'hero_spawn',
        id: n.id,
        x: HERO.spawn.DEF.x,
        z: HERO.spawn.DEF.z,
      }),
    );
    const a = heroStub(w, 'archer', 'ATT', 200, 100);
    kill(w, a);
    run(w, secondsToTicks(GLOBAL.respawnBase) + 1);
    expect(heroOf(w, 0)!.pos).toMatchObject({ x: 240, z: 128 });
  });

  it('dead heroes force commander view; the view shows the respawn timer', () => {
    const m = createMatch({ seed: 2, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    m.applyCommand(0, { t: 'heroMode', on: true });
    kill(m.world, heroOf(m.world, 0)!);
    m.step();
    const v = m.viewFor(0).ownHero!;
    expect(v).toMatchObject({ alive: false, heroMode: false, deaths: 1, id: 0 });
    expect(v.respawnIn).toBeCloseTo(12 - 0.05, 6);
  });

  it('a new round resets the death count; the class persists', () => {
    const m = createMatch({ seed: 2, firstAttacker: 0 });
    m.start();
    m.heroPick = ['thief', 'mage'];
    setPhase(m, 'BATTLE');
    kill(m.world, heroOf(m.world, 0)!);
    expect(m.world.heroes.slots[0].deaths).toBe(1);
    m.applyCommand(0, { t: 'surrenderRound' });
    for (let i = 0; i < secondsToTicks(GLOBAL.roundEndSeconds) + 1; i++) m.step();
    expect(m.phase).toBe('PREP');
    setPhase(m, 'BATTLE');
    expect(m.world.heroes.slots[0].deaths).toBe(0);
    // Round 2: P0 defends with the persisted thief pick.
    expect(heroOf(m.world, 0)).toMatchObject({ heroClass: 'thief', side: 'DEF' });
  });
});

describe('hero AI (TECH_PLAN §7.3)', () => {
  it('never casts R, but uses Q/E on groups', () => {
    for (const cls of ['knight', 'archer', 'mage', 'thief'] as HeroClass[]) {
      const w = newWorld(3);
      const h = heroStub(w, cls, 'ATT', 230, 128);
      expect(h.controlled).toBe(false);
      h.maxHp = h.hp = 1e6;
      for (let i = 0; i < 6; i++) guard(w, 222 + (i % 3), 126 + Math.floor(i / 3) * 2);
      const evs: SimEvent[] = run(w, secondsToTicks(30));
      const casts = evs.filter((e) => e.t === 'hero_ability' && e.heroId === h.id);
      expect(casts.some((e) => e.t === 'hero_ability' && R_ABILITIES.has(e.ability))).toBe(false);
      expect(casts.length).toBeGreaterThan(0);
      if (cls !== 'thief') {
        const qe = casts.filter(
          (e) => e.t === 'hero_ability' && !['sword', 'bow', 'bolt', 'dagger'].includes(e.ability),
        );
        expect(qe.length).toBeGreaterThan(0);
      }
    }
  });

  it('holds within 6 m of its anchor and fights enemies within 15 m', () => {
    const w = newWorld();
    const h = heroStub(w, 'knight', 'ATT', 236, 128);
    const near = guard(w, 226, 128, false);
    const far = guard(w, 210, 128, false);
    run(w, secondsToTicks(8));
    expect(near.alive).toBe(false);
    expect(far.hp).toBe(150);
    run(w, secondsToTicks(8));
    expect(Math.hypot(h.pos.x - 236, h.pos.z - 128)).toBeLessThanOrEqual(HERO_AI.anchorRadius + 1);
  });

  it('retreats to its spawn below 25 % HP and returns above 60 %', () => {
    const w = newWorld();
    const h = heroStub(w, 'archer', 'ATT', 200, 128);
    h.hp = h.maxHp * 0.2;
    h.hc.lastDamageTick = w.tick;
    run(w, 1);
    expect(h.ai.mode).toBe('retreat');
    run(w, secondsToTicks(8));
    expect(Math.hypot(h.pos.x - HERO.spawn.ATT.x, h.pos.z - HERO.spawn.ATT.z)).toBeLessThan(2);
    // Regenerates 2 %/s after 5 s without damage; leaves Retreat above 60 %.
    run(w, secondsToTicks(25));
    expect(h.hp / h.maxHp).toBeGreaterThan(HERO_AI.retreatUntil);
    expect(h.ai.mode).toBe('hold');
  });

  it('regenerates 2 % maxHp per second only after 5 s without damage', () => {
    const w = newWorld();
    const h = heroStub(w, 'knight', 'ATT', 236, 128);
    h.hp = 500;
    h.hc.lastDamageTick = w.tick;
    run(w, secondsToTicks(4));
    expect(h.hp).toBe(500);
    run(w, secondsToTicks(2));
    expect(h.hp).toBeGreaterThan(500);
    expect(h.hp).toBeLessThanOrEqual(500 + 1000 * HERO.regenPerSec * 1.1);
  });

  it('follows a commander move order (FollowOrder), then holds there', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    m.heroPick = ['knight', 'knight'];
    setPhase(m, 'BATTLE');
    const h = heroOf(m.world, 0)!;
    const r = m.applyCommand(0, {
      t: 'order',
      unitIds: [h.id],
      kind: 'move',
      point: { x: 220, z: 110 },
    });
    expect(r.ok).toBe(true);
    for (let i = 0; i < secondsToTicks(10); i++) m.step();
    expect(Math.hypot(h.pos.x - 220, h.pos.z - 110)).toBeLessThan(2);
    expect(h.ai.mode).toBe('hold');
    expect(h.ai.anchor).toEqual({ x: 220, z: 110, layer: 0 });
  });

  it('a DEF AI hero walks up the stairs to a wall-walk order', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    m.heroPick = ['knight', 'archer'];
    setPhase(m, 'BATTLE');
    const h = heroOf(m.world, 1)!;
    const r = m.applyCommand(1, {
      t: 'order',
      unitIds: [h.id],
      kind: 'move',
      point: { x: 150.5, z: 110.5 },
      layer: 1,
    });
    expect(r.ok).toBe(true);
    for (let i = 0; i < secondsToTicks(30) && h.layer === 0; i++) m.step();
    expect(h.layer).toBe(1);
  });
});

describe('hero events (TECH_PLAN §8.3)', () => {
  it('ability casts, hits and planted charges carry positions', () => {
    const w = newWorld();
    const h = heroStub(w, 'knight', 'ATT', 236, 120);
    h.controlled = true;
    h.rot = h.body.yaw = 0;
    const v = guard(w, 236, 122, false);
    swordAttack(w, h);
    castHeroAbility(w, h, 'E', { x: 0, y: 0, z: 0 });
    const evs = run(w, 1);
    expect(evs).toContainEqual({
      t: 'hero_ability',
      heroId: h.id,
      ability: 'sword',
      x: 236,
      y: h.pos.y,
      z: 120,
      tx: 236,
      tz: 122.5,
    });
    expect(evs).toContainEqual(
      expect.objectContaining({ t: 'hero_ability', ability: 'warCry', x: 236, z: 120 }),
    );
    expect(evs).toContainEqual(
      expect.objectContaining({ t: 'hero_hit', heroId: h.id, targetId: v.id, x: 236, z: 122 }),
    );
    const th = heroStub(w, 'thief', 'ATT', 112, 133);
    th.controlled = true;
    castHeroAbility(w, th, 'R', { x: 0, y: 0, z: 0 });
    const evs2 = run(w, secondsToTicks(3));
    expect(evs2).toContainEqual(
      expect.objectContaining({ t: 'hero_ability', ability: 'plantCharge', x: 112, z: 133 }),
    );
    expect(evs2).toContainEqual(
      expect.objectContaining({ t: 'charge_planted', heroId: th.id, x: 112, z: 133 }),
    );
  });
});
