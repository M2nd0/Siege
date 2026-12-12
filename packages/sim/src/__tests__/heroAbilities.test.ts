import { describe, expect, it } from 'vitest';
import {
  HERO,
  HERO_ABILITIES,
  HeroButton,
  type HeroClass,
  type HeroInput,
  type Side,
  type StructureType,
  type UnitType,
} from '@siege/shared';
import { hit, type HitSource } from '../combat/damage';
import { hasStatus } from '../combat/status';
import {
  castHeroAbility,
  daggerAttack,
  releaseBow,
  swordAttack,
  boltAttack,
} from '../hero/abilities';
import { worldHeroEnv } from '../hero/env';
import { processHeroInput } from '../hero/update';
import { createStructure } from '../structures/structures';
import { orderHold } from '../units/orders';
import { spawnUnit } from '../units/spawn';
import { secondsToTicks } from '../time';
import type { HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { SimEvent } from '../world/events';
import { collectUnits, drainEvents, type World } from '../world/world';
import { heroStub, newWorld, placeHero, run } from './helpers';

const P = HERO.playerDamageMult;
const K = HERO_ABILITIES.knight;
const A = HERO_ABILITIES.archer;
const M = HERO_ABILITIES.mage;
const T = HERO_ABILITIES.thief;

/** Player-controlled hero at (x, z) facing `yaw` (0 = +Z, π/2 = +X). */
function hero(w: World, cls: HeroClass, side: Side, x: number, z: number, yaw = 0): HeroEntity {
  const h = heroStub(w, cls, side, x, z);
  h.controlled = true;
  face(h, yaw);
  return h;
}

function face(h: HeroEntity, yaw: number, pitch = 0): void {
  h.rot = yaw;
  h.body.yaw = yaw;
  h.body.pitch = pitch;
}

/** Passive dummy unit: holds and never attacks. */
function dummy(w: World, type: UnitType, side: Side, x: number, z: number): UnitEntity {
  const u = spawnUnit(w, type, side, x, z);
  orderHold(u);
  u.attack = null;
  refresh(w);
  return u;
}

function refresh(w: World): void {
  w.units = collectUnits(w);
  w.grid.rebuild(w.units);
}

function structure(
  w: World,
  type: StructureType,
  side: Side,
  x0: number,
  z0: number,
  sx: number,
  sz: number,
): StructureEntity {
  const N = w.map.size;
  const cells: number[] = [];
  for (let z = z0; z < z0 + sz; z++) for (let x = x0; x < x0 + sx; x++) cells.push(z * N + x);
  return createStructure(w, type, side, cells, { x0, z0, x1: x0 + sx, z1: z0 + sz });
}

const at = (x: number, z: number): { x: number; y: number; z: number } => ({ x, y: 0, z });

function events(w: World, ticks: number): SimEvent[] {
  return run(w, ticks);
}

describe('Knight (TECH_PLAN §7.2)', () => {
  it('LMB sword arc, damage and interval', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    const front = dummy(w, 'footman', 'DEF', 236, 122);
    const side = dummy(w, 'footman', 'DEF', 238, 121.2); // 59° off the facing, outside the arc
    const back = dummy(w, 'footman', 'DEF', 236, 118);
    expect(swordAttack(w, h)).toBe(true);
    expect(front.hp).toBeCloseTo(150 - K.sword.damage * P, 6);
    expect(back.hp).toBe(150);
    expect(side.hp).toBe(150);
    expect(swordAttack(w, h)).toBe(false);
    w.tick += secondsToTicks(K.sword.interval);
    expect(swordAttack(w, h)).toBe(true);
  });

  it('LMB sword hits at most maxTargets enemies, nearest first (P16-1)', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    const near = dummy(w, 'footman', 'DEF', 236, 121);
    const mid = dummy(w, 'footman', 'DEF', 236.4, 121.5);
    const far = dummy(w, 'footman', 'DEF', 235.6, 122.2);
    expect(swordAttack(w, h)).toBe(true);
    const hits = [near, mid, far].filter((u) => u.hp < 150).length;
    expect(hits).toBe(Math.min(3, K.sword.maxTargets));
    expect(near.hp).toBeLessThan(150);
  });

  it('RMB block: frontal 120° takes −80 %', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    h.hc.buttons = HeroButton.RMB;
    const shooterFront = dummy(w, 'footman', 'DEF', 236, 126);
    const before = h.hp;
    const src = {
      id: shooterFront.id,
      side: 'DEF' as const,
      damage: 100,
      vsStructures: 1,
      vsUnits: 1,
      x: 236,
      z: 126,
    };
    stepHit(w, h, src);
    expect(before - h.hp).toBeCloseTo(100 * (1 - K.block.reduction), 6);
    const hp2 = h.hp;
    stepHit(w, h, { ...src, x: 236, z: 114 });
    expect(hp2 - h.hp).toBeCloseTo(100, 6);
  });

  it('Q Shield Bash: cone, damage, knockback, stun, cooldown', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    const v = dummy(w, 'footman', 'DEF', 236, 122);
    const out = dummy(w, 'footman', 'DEF', 236, 124);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    expect(v.hp).toBeCloseTo(150 - K.shieldBash.damage * P, 6);
    expect(out.hp).toBe(150);
    expect(hasStatus(v.statuses, 'stun', w.tick)).toBe(true);
    expect(hasStatus(v.statuses, 'stun', w.tick + secondsToTicks(K.shieldBash.stun))).toBe(false);
    const evs = drainEvents(w);
    expect(evs).toContainEqual(
      expect.objectContaining({ t: 'knockback', id: v.id, meters: K.shieldBash.knockback }),
    );
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
    w.tick += secondsToTicks(K.shieldBash.cooldown);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
  });
});

/** Applies one hit with the full damage formula. */
function stepHit(w: World, h: HeroEntity, src: HitSource): void {
  hit(w, h, src, 'melee');
}

describe('Archer (TECH_PLAN §7.2)', () => {
  it('LMB charged bow: damage scales with charge, arrow with gravity', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 125);
    expect(releaseBow(w, h, 0.1)).toBe(false);
    expect(releaseBow(w, h, 1.0)).toBe(true);
    const evs = events(w, 10);
    expect(v.hp).toBeCloseTo(150 - A.bow.maxDamage * P, 6);
    expect(evs).toContainEqual(
      expect.objectContaining({ t: 'hero_hit', heroId: h.id, targetId: v.id }),
    );
    // Half charge: midpoint damage.
    const v2 = dummy(w, 'footman', 'DEF', 236, 125);
    v.alive = false;
    refresh(w);
    expect(releaseBow(w, h, 0.6)).toBe(true);
    events(w, 10);
    expect(v2.hp).toBeCloseTo(150 - ((A.bow.minDamage + A.bow.maxDamage) / 2) * P, 6);
  });

  it('LMB via input: hold to charge, release to shoot', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 125);
    const env = worldHeroEnv(w);
    const frame = (b: number): HeroInput => ({
      seq: 0,
      dt: HERO.inputDt,
      moveX: 0,
      moveZ: 0,
      yaw: 0,
      pitch: 0,
      buttons: b,
    });
    for (let i = 0; i < 60; i++) processHeroInput(w, env, h, frame(HeroButton.LMB));
    processHeroInput(w, env, h, frame(0));
    events(w, 10);
    expect(v.hp).toBeCloseTo(150 - A.bow.maxDamage * P, 6);
  });

  it('Q Volley: arrows over 1 s, cooldown', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 120);
    v.maxHp = v.hp = 1000;
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    events(w, secondsToTicks(A.volley.seconds) + 10);
    expect(1000 - v.hp).toBeCloseTo(A.volley.arrows * A.volley.damage * P, 6);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
  });
});

describe('Mage (TECH_PLAN §7.2)', () => {
  it('LMB magic bolt: damage and interval', () => {
    const w = newWorld();
    const h = hero(w, 'mage', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 130);
    expect(boltAttack(w, h)).toBe(true);
    expect(boltAttack(w, h)).toBe(false);
    events(w, 10);
    expect(v.hp).toBeCloseTo(150 - M.bolt.damage * P, 6);
    w.tick += secondsToTicks(M.bolt.interval);
    expect(boltAttack(w, h)).toBe(true);
  });

  it('Q Fireball: AoE damage, cooldown', () => {
    const w = newWorld();
    const h = hero(w, 'mage', 'ATT', 236, 110);
    const a = dummy(w, 'footman', 'DEF', 236, 125);
    const b = dummy(w, 'footman', 'DEF', 238, 127);
    const c = dummy(w, 'footman', 'DEF', 236, 133);
    expect(castHeroAbility(w, h, 'Q', at(236, 125))).toBe(true);
    events(w, 20);
    expect(a.hp).toBeCloseTo(150 - M.fireball.damage * P, 6);
    expect(b.hp).toBeCloseTo(150 - M.fireball.damage * P, 6);
    expect(c.hp).toBe(150);
    expect(castHeroAbility(w, h, 'Q', at(236, 125))).toBe(false);
  });
});

describe('Thief (TECH_PLAN §7.2)', () => {
  it('LMB dagger: damage; backstab from the rear multiplies it', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'ATT', 236, 120);
    const v = dummy(w, 'shieldbearer', 'DEF', 236, 121.5);
    v.rot = Math.PI; // faces the thief
    expect(daggerAttack(w, h)).toBe(true);
    expect(200 - v.hp).toBeCloseTo(T.dagger.damage * P, 6);
    v.rot = 0; // turned away: the thief is behind it
    w.tick += secondsToTicks(T.dagger.interval);
    const hp = v.hp;
    expect(daggerAttack(w, h)).toBe(true);
    expect(hp - v.hp).toBeCloseTo(T.dagger.damage * P * T.dagger.backstab, 6);
  });

  it('ATT Q Disarm Traps: reveals and disables traps within 8 m for the round, cd 15', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'ATT', 120, 100);
    const near = structure(w, 'spikes', 'DEF', 124, 100, 2, 2);
    const far = structure(w, 'spikes', 'DEF', 132, 100, 2, 2);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    expect(w.reveal.revealed.has(near.id)).toBe(true);
    expect(w.reveal.revealed.has(far.id)).toBe(false);
    // An ATT unit walking over the disabled trap is not hurt.
    const u = dummy(w, 'swordsman', 'ATT', 125, 101);
    events(w, 5);
    expect(u.hp).toBe(120);
    expect(near.trap!.charges).toBe(4);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
  });

  it('DEF Q Lay Trap: free spikes at the feet, max 5 active, cd 20', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'DEF', 120, 100);
    const gold = w.economy.DEF.gold;
    for (let i = 0; i < 5; i++) {
      placeHero(w, h, 100 + i * 4, 100);
      h.hc.readyQ = 0;
      expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    }
    placeHero(w, h, 130, 100);
    h.hc.readyQ = 0;
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
    expect(w.economy.DEF.gold).toBe(gold);
    const traps = [...w.entities.values()].filter(
      (e) => e.kind === 'Structure' && e.type === 'spikes',
    );
    expect(traps).toHaveLength(5);
    expect(traps[0]!.kind === 'Structure' && traps[0]!.hiddenFromAtt).toBe(true);
    // The cooldown applies after a successful lay.
    const t2 = hero(w, 'thief', 'DEF', 140, 100);
    expect(castHeroAbility(w, t2, 'Q', at(0, 0))).toBe(true);
    placeHero(w, t2, 145, 100);
    expect(castHeroAbility(w, t2, 'Q', at(0, 0))).toBe(false);
    // An ATT unit entering a laid trap triggers it.
    const u = dummy(w, 'swordsman', 'ATT', 140, 100);
    events(w, 2);
    expect(u.hp).toBe(120 - 40);
  });
});

describe('one ability per hero (DECISIONS 2026-12-02)', () => {
  it('only Q works; E and R do nothing for every class', () => {
    for (const cls of ['knight', 'archer', 'mage', 'thief'] as const) {
      const w = newWorld();
      const h = hero(w, cls, 'ATT', 236, 120);
      expect(castHeroAbility(w, h, 'E', at(236, 125))).toBe(false);
      expect(castHeroAbility(w, h, 'R', at(236, 125))).toBe(false);
    }
  });
});
