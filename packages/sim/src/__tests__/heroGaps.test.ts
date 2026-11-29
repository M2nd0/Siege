import { describe, expect, it } from 'vitest';
import {
  GLOBAL,
  HERO,
  HeroButton,
  SnapshotBuilder,
  decodeSnapshot,
  encodeSnapshot,
  type HeroInput,
  type Side,
  type UnitType,
} from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { spawnProjectileFrom } from '../combat/projectiles';
import { castHeroAbility } from '../hero/abilities';
import { worldHeroEnv } from '../hero/env';
import { heroOf } from '../hero/state';
import { processHeroInput } from '../hero/update';
import { createMatch } from '../match/match';
import { createStructure } from '../structures/structures';
import { orderHold } from '../units/orders';
import { spawnUnit } from '../units/spawn';
import { onMeleeHit } from '../units/specials';
import { secondsToTicks } from '../time';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { SimEvent } from '../world/events';
import { stepWorld } from '../world/step';
import { collectUnits, drainEvents, type World } from '../world/world';
import { heroStub, newWorld, placeHero, run, setPhase } from './helpers';

const fwd = (yaw: number, buttons = 0): HeroInput => ({
  seq: 0,
  dt: HERO.inputDt,
  moveX: 0,
  moveZ: 1,
  yaw,
  pitch: 0,
  buttons,
});

function dummy(w: World, type: UnitType, side: Side, x: number, z: number): UnitEntity {
  const u = spawnUnit(w, type, side, x, z);
  orderHold(u);
  u.attack = null;
  w.units = collectUnits(w);
  w.grid.rebuild(w.units);
  return u;
}

function controlled(
  w: World,
  cls: HeroEntity['heroClass'],
  side: Side,
  x: number,
  z: number,
  yaw = 0,
): HeroEntity {
  const h = heroStub(w, cls, side, x, z);
  h.controlled = true;
  h.rot = h.body.yaw = yaw;
  return h;
}

/** Real ticks with three player frames each (the hero update itself has no queued inputs). */
function play(w: World, h: HeroEntity, inp: HeroInput, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    const env = worldHeroEnv(w);
    for (let i = 0; i < HERO.inputsPerTick; i++) processHeroInput(w, env, h, inp);
    stepWorld(w);
    out.push(...drainEvents(w));
  }
  return out;
}

describe('heroes collide with units', () => {
  it('a hero cannot walk through an enemy line; the line is not pushed', () => {
    const w = newWorld();
    const line: UnitEntity[] = [];
    for (let i = 0; i < 21; i++) line.push(dummy(w, 'footman', 'DEF', 226 + i * 0.9, 130));
    const start = line.map((u) => ({ x: u.pos.x, z: u.pos.z }));
    const h = controlled(w, 'knight', 'ATT', 235.15, 124);
    play(w, h, fwd(0, HeroButton.SPRINT), secondsToTicks(5));
    // At most wedged into the cusp between two footmen (0.72 m deep), never through.
    expect(h.pos.z).toBeLessThanOrEqual(130 - 0.7);
    line.forEach((u, i) => {
      expect(Math.abs(u.pos.x - start[i]!.x)).toBeLessThan(1e-3);
      expect(Math.abs(u.pos.z - start[i]!.z)).toBeLessThan(1e-3);
    });
  });

  it('an enemy hero blocks the capsule too', () => {
    const w = newWorld();
    controlled(w, 'knight', 'DEF', 236, 130);
    const h = controlled(w, 'thief', 'ATT', 236.05, 125);
    play(w, h, fwd(0), secondsToTicks(3));
    expect(Math.hypot(h.pos.x - 236, h.pos.z - 130)).toBeGreaterThanOrEqual(2 * HERO.radius - 1e-3);
  });

  it('friendly units are pushed aside by separation and the hero walks through', () => {
    const w = newWorld();
    const line: UnitEntity[] = [];
    for (let i = 0; i < 11; i++) line.push(dummy(w, 'swordsman', 'ATT', 231 + i * 0.9, 130));
    const start = line.map((u) => ({ x: u.pos.x, z: u.pos.z }));
    const h = controlled(w, 'knight', 'ATT', 235.5, 124);
    play(w, h, fwd(0), secondsToTicks(3));
    expect(h.pos.z).toBeGreaterThan(135);
    for (const u of line) {
      expect(Math.hypot(u.pos.x - h.pos.x, u.pos.z - h.pos.z)).toBeGreaterThanOrEqual(
        u.radius + HERO.radius - 1e-3,
      );
    }
    expect(
      line.some((u, i) => Math.hypot(u.pos.x - start[i]!.x, u.pos.z - start[i]!.z) > 0.3),
    ).toBe(true);
  });

  it('the Knight Charge ploughs through enemy units', () => {
    const w = newWorld();
    const h = controlled(w, 'knight', 'ATT', 236, 120);
    for (let i = 0; i < 7; i++) dummy(w, 'footman', 'DEF', 233.3 + i * 0.9, 124);
    castHeroAbility(w, h, 'R', { x: 0, y: 0, z: 0 });
    play(w, h, { ...fwd(0), moveZ: 0 }, secondsToTicks(1.3));
    expect(h.pos.z).toBeGreaterThan(130);
  });
});

describe('ownHero in the binary snapshot', () => {
  it('Match view → snapshot → decode keeps the hero id, mode and respawn timer', () => {
    const m = createMatch({ seed: 3, firstAttacker: 0 });
    m.start();
    m.heroPick = ['mage', 'archer'];
    setPhase(m, 'BATTLE');
    m.applyCommand(0, { t: 'heroMode', on: true });
    const b = new SnapshotBuilder();
    const h = heroOf(m.world, 0)!;
    let snap = decodeSnapshot(encodeSnapshot(b.build(m.viewFor(0))));
    expect(snap.ownHero).toMatchObject({
      id: h.id,
      heroClass: 'mage',
      alive: true,
      heroMode: true,
      respawnIn: 0,
    });
    expect(snap.ownHero!.toggleIn).toBe(30);
    applyDamage(m.world, h, 1e9, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    m.step();
    snap = decodeSnapshot(encodeSnapshot(b.build(m.viewFor(0))));
    expect(snap.ownHero).toMatchObject({ id: 0, alive: false, heroMode: false, deaths: 1 });
    // 11.95 s left after one tick, in deciseconds.
    expect(snap.ownHero!.respawnIn).toBe(GLOBAL.respawnBase * 10);
  });
});

describe('AI hold anchor keeps its layer', () => {
  it('a DEF AI hero anchored on the wall-walk returns to the wall-walk, not the ground', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    m.heroPick = ['knight', 'archer'];
    setPhase(m, 'BATTLE');
    const h = heroOf(m.world, 1)!;
    m.applyCommand(1, {
      t: 'order',
      unitIds: [h.id],
      kind: 'move',
      point: { x: 150.5, z: 110.5 },
      layer: 1,
    });
    for (let i = 0; i < secondsToTicks(30) && h.ai.order; i++) m.step();
    expect(h.ai.anchor).toEqual({ x: 150.5, z: 110.5, layer: 1 });
    // Knocked down into the courtyard, 3 m from the anchor horizontally.
    placeHero(m.world, h, 147.5, 110.5, 0);
    h.ai.anchor = { x: 150.5, z: 110.5, layer: 1 };
    for (let i = 0; i < secondsToTicks(30) && h.layer === 0; i++) m.step();
    expect(h.layer).toBe(1);
    for (let i = 0; i < secondsToTicks(10); i++) m.step();
    expect(h.layer).toBe(1);
    expect(Math.hypot(h.pos.x - 150.5, h.pos.z - 110.5)).toBeLessThanOrEqual(6.5);
  });

  it('leaving hero mode on the wall-walk anchors on layer 1', () => {
    const m = createMatch({ seed: 4, firstAttacker: 0 });
    m.start();
    setPhase(m, 'BATTLE');
    const h = heroOf(m.world, 1)!;
    m.applyCommand(1, { t: 'heroMode', on: true });
    placeHero(m.world, h, 150.5, 120.5, 1);
    for (let i = 0; i < secondsToTicks(GLOBAL.heroToggleCooldown); i++) m.step();
    m.applyCommand(1, { t: 'heroMode', on: false });
    for (let i = 0; i < secondsToTicks(GLOBAL.heroExitDelay) + 1; i++) m.step();
    expect(h.controlled).toBe(false);
    expect(h.ai.anchor.layer).toBe(1);
  });
});

describe('heroes receive knockback (only siege machines are immune)', () => {
  const moved = (h: HeroEntity, x: number, z: number): number =>
    Math.hypot(h.pos.x - x, h.pos.z - z);

  it('troll AoE hit knocks a hero 3 m', () => {
    const w = newWorld();
    const h = controlled(w, 'knight', 'DEF', 236, 122);
    const troll = spawnUnit(w, 'troll', 'ATT', 236, 120);
    onMeleeHit(w, troll, [h]);
    expect(drainEvents(w)).toContainEqual(
      expect.objectContaining({ t: 'knockback', id: h.id, meters: 3 }),
    );
    run(w, secondsToTicks(0.5));
    expect(moved(h, 236, 122)).toBeCloseTo(3, 1);
    expect(h.pos.z).toBeGreaterThan(122);
  });

  it('a troll attacking a hero knocks it through the normal attack path', () => {
    const w = newWorld();
    const h = controlled(w, 'archer', 'DEF', 236, 122.5);
    h.maxHp = h.hp = 1e5;
    spawnUnit(w, 'troll', 'ATT', 236, 120);
    const evs = run(w, secondsToTicks(4));
    expect(evs.some((e) => e.t === 'knockback' && e.id === h.id)).toBe(true);
  });

  it('a ram hit knocks a hero in front of it', () => {
    const w = newWorld();
    const h = controlled(w, 'thief', 'DEF', 236, 122);
    const ram = spawnUnit(w, 'ram', 'ATT', 236, 120);
    ram.rot = 0;
    w.heroList = [h];
    onMeleeHit(w, ram, []);
    run(w, secondsToTicks(0.5));
    expect(moved(h, 236, 122)).toBeCloseTo(2, 1);
  });

  it('Shield Bash and Charge knock enemy heroes; siege machines stay put; the troll moves', () => {
    const w = newWorld();
    const k = controlled(w, 'knight', 'ATT', 236, 120);
    const d = controlled(w, 'mage', 'DEF', 236.3, 121.6);
    const ram = dummy(w, 'ram', 'DEF', 234.2, 122.3);
    const troll = dummy(w, 'troll', 'DEF', 238, 122.3);
    castHeroAbility(w, k, 'Q', { x: 0, y: 0, z: 0 });
    run(w, secondsToTicks(0.5));
    expect(moved(d, 236.3, 121.6)).toBeGreaterThan(3);
    expect(Math.hypot(ram.pos.x - 234.2, ram.pos.z - 122.3)).toBeLessThan(0.05);
    expect(Math.hypot(troll.pos.x - 238, troll.pos.z - 122.3)).toBeGreaterThan(2);
    // Charge.
    const w2 = newWorld();
    const k2 = controlled(w2, 'knight', 'ATT', 236, 120);
    const d2 = controlled(w2, 'mage', 'DEF', 236, 124);
    castHeroAbility(w2, k2, 'R', { x: 0, y: 0, z: 0 });
    const evs = play(w2, k2, { ...fwd(0), moveZ: 0 }, secondsToTicks(1.3));
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: d2.id }));
  });

  it('explosions knock heroes and units away: Fireball, Meteor, catapult stone', () => {
    const w = newWorld();
    const m = controlled(w, 'mage', 'ATT', 236, 105);
    const d = controlled(w, 'knight', 'DEF', 236, 121);
    d.maxHp = d.hp = 1e5;
    const f = dummy(w, 'footman', 'DEF', 238, 120);
    f.maxHp = f.hp = 1e5;
    castHeroAbility(w, m, 'Q', { x: 236, y: 0, z: 120 });
    let evs = run(w, 20);
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: d.id, meters: 2 }));
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: f.id, meters: 2 }));
    castHeroAbility(w, m, 'R', { x: d.pos.x, y: 0, z: d.pos.z - 1 });
    evs = run(w, secondsToTicks(3));
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: d.id, meters: 4 }));
    // Catapult stone at a DEF wall with the hero beside it.
    const N = w.map.size;
    const wall = createStructure(w, 'stoneWall', 'DEF', [140 * N + 230, 140 * N + 231], {
      x0: 230,
      z0: 140,
      x1: 232,
      z1: 141,
    });
    placeHero(w, d, 231, 142);
    const cat = spawnUnit(w, 'catapult', 'ATT', 231, 170);
    spawnProjectileFrom(w, cat, { x: 231, y: 2, z: 170 }, 'stone', 3, wall, {
      id: cat.id,
      side: 'ATT',
      damage: 10,
      vsStructures: 1,
      vsUnits: 0.5,
      x: 231,
      z: 170,
    });
    evs = run(w, secondsToTicks(2.5));
    expect(evs).toContainEqual(expect.objectContaining({ t: 'knockback', id: d.id, meters: 1.5 }));
  });
});
