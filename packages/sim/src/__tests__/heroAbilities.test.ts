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
import { hasStatus, statusA, statusB } from '../combat/status';
import { visibleEntitiesFor } from '../fog/view';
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
import { stepWorld } from '../world/step';
import { collectUnits, drainEvents, getCore, type World } from '../world/world';
import { heroStub, mapStructure, newWorld, placeHero, run } from './helpers';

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
  it('LMB sword arc: 100°, 2.5 m, balance dmg, 0.9 s', () => {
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
    expect(before - h.hp).toBeCloseTo(100 * (1 - 0.3) * 0.2, 6);
    const hp2 = h.hp;
    stepHit(w, h, { ...src, x: 236, z: 114 });
    expect(hp2 - h.hp).toBeCloseTo(100 * (1 - 0.3), 6);
  });

  it('Q Shield Bash: cone 3 m, 40 dmg, knockback 4 m, stun 1.5 s, cd 10', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    const v = dummy(w, 'footman', 'DEF', 236, 122);
    const out = dummy(w, 'footman', 'DEF', 236, 124);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    expect(v.hp).toBeCloseTo(150 - 40 * P, 6);
    expect(out.hp).toBe(150);
    expect(hasStatus(v.statuses, 'stun', w.tick)).toBe(true);
    expect(hasStatus(v.statuses, 'stun', w.tick + secondsToTicks(K.shieldBash.stun))).toBe(false);
    const evs = drainEvents(w);
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: v.id, meters: 4 }));
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
    w.tick += secondsToTicks(K.shieldBash.cooldown);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
  });

  it('E War Cry: allies within 10 m +20 % speed, +25 % damage for 6 s, cd 20', () => {
    const w = newWorld();
    const h = hero(w, 'knight', 'ATT', 236, 120);
    const near = dummy(w, 'swordsman', 'ATT', 236, 128);
    const far = dummy(w, 'swordsman', 'ATT', 236, 132);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(true);
    expect(statusA(near.statuses, 'buff', w.tick)).toBe(K.warCry.speed);
    expect(statusB(near.statuses, 'buff', w.tick)).toBe(K.warCry.damage);
    expect(statusA(h.statuses, 'buff', w.tick)).toBe(K.warCry.speed);
    expect(hasStatus(far.statuses, 'buff', w.tick)).toBe(false);
    expect(hasStatus(near.statuses, 'buff', w.tick + secondsToTicks(6))).toBe(false);
    w.tick += secondsToTicks(K.warCry.cooldown) - 1;
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(false);
  });

  it('R Charge: 12 m dash, 120 dmg + knockback to units, 600 to the first wall/gate, cd 60; AI never', () => {
    const w = newWorld();
    // ATT knight on the bridge charging west into the main gate (x = 152).
    const h = hero(w, 'knight', 'ATT', 162.5, 128, -Math.PI / 2);
    const gate = mapStructure(w, 'outer_gate');
    const v = dummy(w, 'footman', 'DEF', 159, 128);
    h.controlled = false;
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(false);
    h.controlled = true;
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(true);
    // Player-controlled heroes move by their inputs: feed idle frames for 1.2 s.
    const env = worldHeroEnv(w);
    const idle: HeroInput = {
      seq: 0,
      dt: HERO.inputDt,
      moveX: 0,
      moveZ: 0,
      yaw: -Math.PI / 2,
      pitch: 0,
      buttons: 0,
    };
    for (let t = 0; t < secondsToTicks(K.charge.seconds) + 2; t++) {
      for (let i = 0; i < 3; i++) processHeroInput(w, env, h, idle);
      stepWorld(w);
    }
    expect(v.hp).toBeLessThanOrEqual(150 - 120 * P + 1e-6);
    expect(gate.maxHp - gate.hp).toBeCloseTo(K.charge.structureDamage * P, 6);
    expect(h.pos.x).toBeGreaterThanOrEqual(152 + HERO.radius - 1e-6);
    expect(h.hc.dash).toBeNull();
    expect(h.hc.readyR - w.tick).toBeGreaterThan(secondsToTicks(K.charge.cooldown) - 40);
  });
});

/** Applies one hit with the full damage formula. */
function stepHit(w: World, h: HeroEntity, src: HitSource): void {
  hit(w, h, src, 'melee');
}

describe('Archer (TECH_PLAN §7.2)', () => {
  it('LMB charged bow 0.2–1.0 s → 30–90 dmg, arrow 60 m/s with gravity', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 125);
    expect(releaseBow(w, h, 0.1)).toBe(false);
    expect(releaseBow(w, h, 1.0)).toBe(true);
    const evs = events(w, 10);
    expect(v.hp).toBeCloseTo(150 - 90 * P, 6);
    expect(evs).toContainEqual(
      expect.objectContaining({ t: 'hero_hit', heroId: h.id, targetId: v.id }),
    );
    // Half charge: 60.
    const v2 = dummy(w, 'footman', 'DEF', 236, 125);
    v.alive = false;
    refresh(w);
    expect(releaseBow(w, h, 0.6)).toBe(true);
    events(w, 10);
    expect(v2.hp).toBeCloseTo(150 - 60 * P, 6);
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
    expect(v.hp).toBeCloseTo(150 - 90 * P, 6);
  });

  it('Q Volley: 5 arrows in 1 s, 30 each, cd 8', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 120);
    v.maxHp = v.hp = 1000;
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(true);
    events(w, secondsToTicks(A.volley.seconds) + 10);
    expect(1000 - v.hp).toBeCloseTo(5 * 30 * P, 6);
    expect(castHeroAbility(w, h, 'Q', at(0, 0))).toBe(false);
  });

  it('E Fire Arrow: 60 + burn 15/s for 5 s; ×3 vs wood walls', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 120);
    expect(castHeroAbility(w, h, 'E', at(236, 120))).toBe(true);
    events(w, 6);
    expect(150 - v.hp).toBeGreaterThanOrEqual(60 * P - 1e-6);
    expect(statusA(v.statuses, 'burn', w.tick)).toBe(A.fireArrow.burnDps);
    const wall = structure(w, 'woodWall', 'DEF', 240, 100, 2, 1);
    face(h, Math.atan2(241 - 236, 100.5 - 110), -0.05);
    v.alive = false;
    refresh(w);
    w.tick += secondsToTicks(A.fireArrow.cooldown);
    expect(castHeroAbility(w, h, 'E', at(241, 100.5))).toBe(true);
    events(w, 6);
    expect(wall.maxHp - wall.hp).toBeCloseTo(60 * P * 3, 6);
  });

  it('R Arrow Rain: point ≤ 50 m, after 1.5 s, r10, 50 dps for 5 s, cd 60', () => {
    const w = newWorld();
    const h = hero(w, 'archer', 'ATT', 236, 100);
    const v = dummy(w, 'shieldbearer', 'DEF', 236, 130);
    v.maxHp = v.hp = 1000;
    const out = dummy(w, 'footman', 'DEF', 236, 145);
    expect(castHeroAbility(w, h, 'R', at(236, 130))).toBe(true);
    events(w, secondsToTicks(A.arrowRain.delay) - 1);
    expect(v.hp).toBe(1000);
    events(w, secondsToTicks(A.arrowRain.seconds) + 5);
    expect(1000 - v.hp).toBeCloseTo(50 * P * A.arrowRain.seconds, 3);
    expect(out.hp).toBe(150);
    // Far points are clamped to 50 m.
    w.tick += secondsToTicks(A.arrowRain.cooldown);
    castHeroAbility(w, h, 'R', at(236, 230));
    const area = [...w.entities.values()].find((e) => e.kind === 'AreaEffect' && e.alive)!;
    expect(area.pos.z).toBeCloseTo(150, 6);
  });
});

describe('Mage (TECH_PLAN §7.2)', () => {
  it('LMB magic bolt: 35 dmg, 40 m/s, 0.7 s', () => {
    const w = newWorld();
    const h = hero(w, 'mage', 'ATT', 236, 110);
    const v = dummy(w, 'footman', 'DEF', 236, 130);
    expect(boltAttack(w, h)).toBe(true);
    expect(boltAttack(w, h)).toBe(false);
    events(w, 10);
    expect(v.hp).toBeCloseTo(150 - 35 * P, 6);
    w.tick += secondsToTicks(M.bolt.interval);
    expect(boltAttack(w, h)).toBe(true);
  });

  it('Q Fireball: 90 dmg AoE r4, range 40, cd 7', () => {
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

  it('E Ice Blast: point ≤ 25 m, r6 slow 50 % 3 s, inner r2.5 stun 1.5 s, cd 14', () => {
    const w = newWorld();
    const h = hero(w, 'mage', 'ATT', 236, 100);
    const inner = dummy(w, 'footman', 'DEF', 236, 120);
    const outer = dummy(w, 'footman', 'DEF', 240, 120);
    const away = dummy(w, 'footman', 'DEF', 236, 128);
    expect(castHeroAbility(w, h, 'E', at(236, 120))).toBe(true);
    expect(statusA(inner.statuses, 'slow', w.tick)).toBe(0.5);
    expect(hasStatus(inner.statuses, 'stun', w.tick)).toBe(true);
    expect(statusA(outer.statuses, 'slow', w.tick)).toBe(0.5);
    expect(hasStatus(outer.statuses, 'stun', w.tick)).toBe(false);
    expect(hasStatus(away.statuses, 'slow', w.tick)).toBe(false);
    expect(hasStatus(inner.statuses, 'slow', w.tick + secondsToTicks(M.iceBlast.slowSeconds))).toBe(
      false,
    );
    expect(castHeroAbility(w, h, 'E', at(236, 120))).toBe(false);
  });

  it('R Meteor: point ≤ 45 m, 2.5 s delay, r7, 400 to units, 1200 to structures, cd 75', () => {
    const w = newWorld();
    // ATT mage west of the castle aiming at a west wall segment.
    const seg = mapStructure(w, 'outer_west_5');
    seg.maxHp = seg.hp = 3000;
    const h = hero(w, 'mage', 'ATT', 55, seg.pos.z, Math.PI / 2);
    const v = dummy(w, 'footman', 'DEF', seg.pos.x + 3, seg.pos.z);
    v.maxHp = v.hp = 1000;
    expect(castHeroAbility(w, h, 'R', at(seg.pos.x, seg.pos.z))).toBe(true);
    events(w, secondsToTicks(M.meteor.delay) - 1);
    expect(seg.hp).toBe(seg.maxHp);
    const evs = events(w, 3);
    expect(seg.maxHp - seg.hp).toBeCloseTo(1200 * P, 6);
    expect(1000 - v.hp).toBeCloseTo(400 * P, 6);
    expect(evs.some((e) => e.t === 'damage' && e.id === seg.id)).toBe(true);
    expect(h.hc.readyR).toBeGreaterThan(w.tick + secondsToTicks(M.meteor.cooldown) - 60);
  });
});

describe('Thief (TECH_PLAN §7.2)', () => {
  it('LMB dagger: 35 dmg, 2 m, 0.5 s; backstab from the rear 120° ×3', () => {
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

  it('ATT E Sabotage: tower disabled 8 s, otherwise a gate opens for 6 s, cd 25', () => {
    const w = newWorld();
    const tower = structure(w, 'arrowTower', 'DEF', 120, 100, 3, 3);
    const h = hero(w, 'thief', 'ATT', 118, 101.5);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(true);
    expect(hasStatus(tower.statuses, 'stun', w.tick + secondsToTicks(8) - 1)).toBe(true);
    expect(hasStatus(tower.statuses, 'stun', w.tick + secondsToTicks(8))).toBe(false);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(false);
    // Gate: the main gate from the bridge.
    const gate = mapStructure(w, 'outer_gate');
    placeHero(w, h, 155, 128);
    h.hc.readyE = 0;
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(true);
    expect(gate.open).toBe(true);
    events(w, secondsToTicks(T.sabotage.gateSeconds) + 1);
    expect(gate.open).toBe(false);
    // Nothing in reach: no cast, no cooldown.
    placeHero(w, h, 236, 120);
    h.hc.readyE = 0;
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(false);
    expect(h.hc.readyE).toBe(0);
  });

  it('DEF E Sabotage siege machine: stopped and disarmed 6 s, cd 25', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'DEF', 236, 120);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(false);
    const ram = spawnUnit(w, 'ram', 'ATT', 236, 124);
    refresh(w);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(true);
    expect(hasStatus(ram.statuses, 'stun', w.tick + secondsToTicks(6) - 1)).toBe(true);
    expect(castHeroAbility(w, h, 'E', at(0, 0))).toBe(false);
  });

  it('R Smoke Bomb: invisible 8 s, breaks on attack, seen by enemy heroes within 3 m', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'ATT', 150, 110);
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(true);
    w.tick++;
    const defView = (): number[] => visibleEntitiesFor(w, 'DEF').map((e) => e.id);
    expect(defView()).not.toContain(h.id);
    const d = hero(w, 'knight', 'DEF', 152, 110);
    expect(defView()).toContain(h.id);
    placeHero(w, d, 160, 110);
    expect(defView()).not.toContain(h.id);
    daggerAttack(w, h);
    expect(hasStatus(h.statuses, 'invisible', w.tick)).toBe(false);
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(false);
  });

  it('ATT R near the enemy core is Plant Charge: 2.5 s channel, explodes after 5 s for 900', () => {
    const w = newWorld();
    const core = getCore(w);
    const h = hero(w, 'thief', 'ATT', 112, 133);
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(true);
    expect(h.hc.channel).not.toBeNull();
    expect(hasStatus(h.statuses, 'invisible', w.tick)).toBe(false);
    let evs = events(w, secondsToTicks(T.plantCharge.channel) + 1);
    const planted = evs.find((e) => e.t === 'charge_planted');
    expect(planted).toMatchObject({ heroId: h.id, x: 112, z: 133, fuse: 5 });
    expect(core.hp).toBe(core.maxHp);
    evs = events(w, secondsToTicks(T.plantCharge.fuse) + 1);
    expect(core.maxHp - core.hp).toBeCloseTo(900 * P, 6);
    expect(evs.some((e) => e.t === 'charge_exploded')).toBe(true);
    // Shared R cooldown (75 s).
    expect(castHeroAbility(w, h, 'R', at(0, 0))).toBe(false);
    // A DEF thief by its own core gets Smoke Bomb.
    const d = hero(w, 'thief', 'DEF', 112, 134);
    expect(castHeroAbility(w, d, 'R', at(0, 0))).toBe(true);
    expect(d.hc.channel).toBeNull();
    expect(hasStatus(d.statuses, 'invisible', w.tick)).toBe(true);
  });

  it('a stun interrupts the Plant Charge channel', () => {
    const w = newWorld();
    const h = hero(w, 'thief', 'ATT', 112, 133);
    castHeroAbility(w, h, 'R', at(0, 0));
    h.statuses.stun = [{ a: 1, b: 0, until: w.tick + 100, sourceId: 0 }];
    const evs = events(w, secondsToTicks(T.plantCharge.channel) + 2);
    expect(evs.some((e) => e.t === 'charge_planted')).toBe(false);
    expect(h.hc.channel).toBeNull();
  });
});
