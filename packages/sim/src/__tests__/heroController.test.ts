import { describe, expect, it } from 'vitest';
import { HERO, HERO_CLASS_STATS, HeroButton, type HeroInput } from '@siege/shared';
import { stepHeroBody, newHeroBody, type HeroEnv, cloneHeroBody } from '../hero/controller';
import { worldHeroEnv } from '../hero/env';
import { processHeroInput } from '../hero/update';
import { createLadder } from '../waves/climb';
import type { HeroEntity } from '../world/entities';
import type { World } from '../world/world';
import { heroStub, mapStructure, newWorld, placeHero } from './helpers';

const input = (yaw: number, over: Partial<HeroInput> = {}): HeroInput => ({
  seq: 0,
  dt: HERO.inputDt,
  moveX: 0,
  moveZ: 1,
  yaw,
  pitch: 0,
  buttons: 0,
  ...over,
});

/** Drives a hero with the same input for `frames` 60 Hz frames (player-controlled). */
function drive(
  world: World,
  h: HeroEntity,
  inp: HeroInput | ((i: number) => HeroInput),
  frames: number,
): void {
  h.controlled = true;
  const env = worldHeroEnv(world);
  for (let i = 0; i < frames; i++) {
    processHeroInput(world, env, h, typeof inp === 'function' ? inp(i) : inp);
  }
}

const yawTo = (fx: number, fz: number, tx: number, tz: number): number =>
  Math.atan2(tx - fx, tz - fz);

describe('hero controller (TECH_PLAN §7.1)', () => {
  it('cannot pass through a wall box', () => {
    const w = newWorld();
    // ATT hero west of the castle walks east, through the moat, into the west wall (x 72–74).
    const h = heroStub(w, 'thief', 'ATT', 62.5, 120.5);
    drive(w, h, input(Math.PI / 2, { buttons: HeroButton.SPRINT }), 60 * 8);
    expect(h.pos.x).toBeLessThanOrEqual(72 - HERO.radius + 1e-6);
    expect(h.pos.x).toBeGreaterThan(70);
    expect(h.layer).toBe(0);
    // It stands in the moat (slowed, cannot climb the 8 m wall).
    expect(h.pos.y).toBeLessThan(0);
  });

  it('collides with the main gate for ATT, while a DEF hero walks through its own gate', () => {
    const w = newWorld();
    const att = heroStub(w, 'knight', 'ATT', 160.5, 128);
    drive(w, att, input(-Math.PI / 2), 60 * 4);
    expect(att.pos.x).toBeGreaterThanOrEqual(152 + HERO.radius - 1e-6);
    const def = heroStub(w, 'knight', 'DEF', 146.5, 125.5);
    drive(w, def, input(Math.PI / 2), 60 * 3);
    expect(def.pos.x).toBeGreaterThan(153);
  });

  it('can climb stairs to layer 1 and walk back down', () => {
    const w = newWorld();
    const nav = w.nav;
    const st = w.map.stairs.find(
      (s) => nav.centerX(s.ground) === 148.5 && nav.centerZ(s.ground) === 120.5,
    )!;
    const gx = nav.centerX(st.ground);
    const gz = nav.centerZ(st.ground);
    const wx = nav.centerX(nav.n + st.wall);
    const wz = nav.centerZ(nav.n + st.wall);
    const yaw = yawTo(gx, gz, wx, wz);
    const h = heroStub(w, 'archer', 'DEF', gx - Math.sin(yaw) * 2, gz - Math.cos(yaw) * 2);
    drive(w, h, input(yaw), 60 * 3);
    expect(h.layer).toBe(1);
    expect(h.pos.y).toBeCloseTo(w.nav.wallWalkHeight, 5);
    // Walking back toward the courtyard from the stair top descends.
    placeHero(w, h, wx, wz, 1);
    drive(w, h, input(yaw + Math.PI), 60 * 3);
    expect(h.layer).toBe(0);
    expect(h.pos.y).toBeLessThan(1);
  });

  it('jumps (6.5 m/s, gravity −20) and lands; dodges 4 m with a 4 s cooldown', () => {
    const w = newWorld();
    const h = heroStub(w, 'thief', 'ATT', 200.5, 140.5);
    let apex = 0;
    drive(w, h, (i) => input(0, { moveZ: 0, buttons: i === 0 ? HeroButton.JUMP : 0 }), 1);
    for (let i = 0; i < 60; i++) {
      drive(w, h, input(0, { moveZ: 0 }), 1);
      apex = Math.max(apex, h.pos.y);
    }
    // v²/2g = 1.056 m (discrete steps land slightly under).
    expect(apex).toBeGreaterThan(0.95);
    expect(apex).toBeLessThan(1.1);
    expect(h.body.grounded).toBe(true);
    const x0 = h.pos.z;
    drive(w, h, (i) => input(0, { moveZ: 0, buttons: i === 0 ? HeroButton.DODGE : 0 }), 30);
    expect(h.pos.z - x0).toBeCloseTo(HERO.dodgeDistance, 0);
    // Second tap within the cooldown does nothing.
    const z1 = h.pos.z;
    drive(w, h, (i) => input(0, { moveZ: 0, buttons: i % 2 === 0 ? HeroButton.DODGE : 0 }), 60);
    expect(h.pos.z).toBeCloseTo(z1, 5);
  });

  it('sprints at the class sprint speed; moat ×0.4', () => {
    const w = newWorld();
    const h = heroStub(w, 'knight', 'ATT', 236.5, 100.5);
    drive(w, h, input(0), 60);
    const ks = HERO_CLASS_STATS.knight;
    expect(h.pos.z - 100.5).toBeCloseTo(ks.speed, 1);
    const z0 = h.pos.z;
    drive(w, h, input(0, { buttons: HeroButton.SPRINT }), 60);
    expect(h.pos.z - z0).toBeCloseTo(ks.sprintSpeed, 1);
    // In the moat (east moat x 152–158 except the bridge): speed × 0.4.
    placeHero(w, h, 155.5, 100.5);
    h.pos.y = h.body.y;
    drive(w, h, input(0), 10);
    const z2 = h.pos.z;
    drive(w, h, input(0), 60);
    expect(h.pos.z - z2).toBeCloseTo(ks.speed * 0.4, 1);
  });

  it('ATT hero climbs a ladder (holding W); DEF hero cannot use it', () => {
    const w = newWorld();
    const seg = mapStructure(w, 'outer_west_5');
    const ladder = createLadder(w, seg)!;
    expect(ladder).not.toBeNull();
    const up = w.nav.links.find((l) => l && l.ownerId === ladder.id && l.from < w.nav.n)!;
    const fx = w.nav.centerX(up.from);
    const fz = w.nav.centerZ(up.from);
    const tx = w.nav.centerX(up.to);
    const tz = w.nav.centerZ(up.to);
    const yaw = yawTo(fx, fz, tx, tz);
    const start = { x: fx - Math.sin(yaw) * 1.5, z: fz - Math.cos(yaw) * 1.5 };

    const def = heroStub(w, 'thief', 'DEF', start.x, start.z);
    drive(w, def, input(yaw), 60 * 6);
    expect(def.layer).toBe(0);
    expect(def.pos.y).toBeLessThan(1);

    const att = heroStub(w, 'thief', 'ATT', start.x, start.z);
    let climbed = false;
    for (let i = 0; i < 60 * 8 && att.layer === 0; i++) {
      drive(w, att, input(yaw), 1);
      climbed ||= att.body.climb !== null;
    }
    expect(climbed).toBe(true);
    expect(att.layer).toBe(1);
    expect(att.pos.y).toBeCloseTo(w.nav.wallWalkHeight, 5);
  });

  it('climbing pauses when W is released', () => {
    const w = newWorld();
    const ladder = createLadder(w, mapStructure(w, 'outer_west_5'))!;
    const up = w.nav.links.find((l) => l && l.ownerId === ladder.id && l.from < w.nav.n)!;
    const yaw = yawTo(
      w.nav.centerX(up.from),
      w.nav.centerZ(up.from),
      w.nav.centerX(up.to),
      w.nav.centerZ(up.to),
    );
    const h = heroStub(
      w,
      'archer',
      'ATT',
      w.nav.centerX(up.from) - Math.sin(yaw) * 0.5,
      w.nav.centerZ(up.from) - Math.cos(yaw) * 0.5,
    );
    drive(w, h, input(yaw), 40);
    expect(h.body.climb).not.toBeNull();
    const y = h.pos.y;
    drive(w, h, input(yaw, { moveZ: 0 }), 30);
    expect(h.pos.y).toBe(y);
  });

  it('is deterministic: replaying inputs from a cloned body gives the same state', () => {
    const w = newWorld();
    const env: HeroEnv = worldHeroEnv(w);
    const params = {
      side: 'ATT' as const,
      speed: 5,
      sprintSpeed: 7,
      speedMult: 1,
      canSprint: true,
      frozen: false,
      forcedVel: null,
    };
    const a = newHeroBody(200.5, 0, 140.5);
    const inputs = Array.from({ length: 120 }, (_, i) =>
      input(i * 0.03, { moveX: Math.sin(i), buttons: i % 37 === 0 ? HeroButton.JUMP : 0 }),
    );
    for (const i of inputs.slice(0, 50)) stepHeroBody(env, a, i, params);
    const b = cloneHeroBody(a);
    for (const i of inputs.slice(50)) {
      stepHeroBody(env, a, i, params);
      stepHeroBody(env, b, i, params);
    }
    expect(b).toEqual(a);
  });
});
