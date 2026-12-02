import { describe, expect, it } from 'vitest';
import { GLOBAL, HERO, HERO_CLASS_STATS, type HeroInput, type PlayerIdx } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { heroModeMult } from '../hero/abilities';
import { heroOf } from '../hero/state';
import { createMatch, type Match } from '../match/match';
import { secondsToTicks } from '../time';
import { setPhase } from './helpers';

const ATT: PlayerIdx = 0;

function battle(): Match {
  const m = createMatch({ seed: 5, firstAttacker: 0 , techLocks: false });
  m.start();
  m.heroPick = ['thief', 'mage'];
  setPhase(m, 'BATTLE');
  return m;
}

const fwd = (seq: number, yaw = 0): HeroInput => ({
  seq,
  dt: HERO.inputDt,
  moveX: 0,
  moveZ: 1,
  yaw,
  pitch: 0,
  buttons: 0,
});

const steps = (m: Match, n: number): void => {
  for (let i = 0; i < n; i++) m.step();
};

describe('hero inputs and hero mode (TECH_PLAN §7.1, §11.5)', () => {
  it('heroes spawn at BATTLE start at their spawn points', () => {
    const m = createMatch({ seed: 5, firstAttacker: 0 , techLocks: false });
    m.start();
    const gold = m.world.economy.ATT.gold;
    expect(m.applyCommand(0, { t: 'pickHero', heroClass: 'archer' }).ok).toBe(true);
    expect(m.world.economy.ATT.gold).toBe(gold - HERO.cost);
    // Switching class in the same PREP is free.
    expect(m.applyCommand(0, { t: 'pickHero', heroClass: 'knight' }).ok).toBe(true);
    expect(m.applyCommand(0, { t: 'pickHero', heroClass: 'archer' }).ok).toBe(true);
    expect(m.world.economy.ATT.gold).toBe(gold - HERO.cost);
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    steps(m, secondsToTicks(GLOBAL.countdownSeconds) + 1);
    expect(m.phase).toBe('BATTLE');
    const a = heroOf(m.world, 0)!;
    const d = heroOf(m.world, 1);
    expect(a).toMatchObject({ heroClass: 'archer', side: 'ATT', pos: { x: 240, z: 128 } });
    // P1 bought no hero.
    expect(d).toBeFalsy();
  });

  it('applies queued inputs at 60 Hz in seq order and acknowledges them', () => {
    const m = battle();
    expect(m.applyCommand(ATT, { t: 'heroMode', on: true }).ok).toBe(true);
    const h = heroOf(m.world, ATT)!;
    const z0 = h.pos.z;
    m.applyHeroInputs(ATT, [fwd(1), fwd(2), fwd(3)]);
    m.step();
    expect(m.heroAck(ATT)).toBe(3);
    expect(h.pos.z - z0).toBeCloseTo(3 * HERO.inputDt * HERO_CLASS_STATS[h.heroClass].speed, 6);
    // Stale and duplicate seqs are dropped.
    m.applyHeroInputs(ATT, [fwd(2), fwd(3)]);
    m.step();
    expect(h.pos.z - z0).toBeCloseTo(3 * HERO.inputDt * HERO_CLASS_STATS[h.heroClass].speed, 6);
    expect(m.viewFor(ATT).ownHero).toMatchObject({ heroMode: true, ack: 3, alive: true });
  });

  it('takes at most 6 inputs per batch and 3 per tick plus a burst', () => {
    const m = battle();
    m.applyCommand(ATT, { t: 'heroMode', on: true });
    const batch = Array.from({ length: 10 }, (_, i) => fwd(i + 1));
    m.applyHeroInputs(ATT, batch);
    expect(m.world.heroes.slots[ATT].queue).toHaveLength(HERO.maxInputsPerBatch);
    m.step();
    expect(m.heroAck(ATT)).toBe(3);
    m.step();
    expect(m.heroAck(ATT)).toBe(6);
  });

  it('player-controlled heroes only move by their inputs; AI heroes act on their own', () => {
    const m = battle();
    m.applyCommand(ATT, { t: 'heroMode', on: true });
    const h = heroOf(m.world, ATT)!;
    const p = { ...h.pos };
    steps(m, 10);
    expect(h.pos).toEqual(p);
    expect(heroOf(m.world, 1)!.controlled).toBe(false);
  });

  it('the toggle is rejected within 3 s; leaving takes 1.5 s and can be cancelled', () => {
    const m = battle();
    expect(m.applyCommand(ATT, { t: 'heroMode', on: true }).ok).toBe(true);
    expect(m.applyCommand(ATT, { t: 'heroMode', on: false })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
    steps(m, secondsToTicks(GLOBAL.heroToggleCooldown) - 1);
    expect(m.applyCommand(ATT, { t: 'heroMode', on: false }).ok).toBe(false);
    m.step();
    expect(m.applyCommand(ATT, { t: 'heroMode', on: false }).ok).toBe(true);
    const h = heroOf(m.world, ATT)!;
    // Exit bar: still player-controlled; F again cancels.
    steps(m, secondsToTicks(GLOBAL.heroExitDelay) - 2);
    expect(h.controlled).toBe(true);
    expect(m.applyCommand(ATT, { t: 'heroMode', on: true }).ok).toBe(true);
    steps(m, secondsToTicks(GLOBAL.heroExitDelay) + 1);
    expect(h.controlled).toBe(true);
    // Leave for real (cooldown passed meanwhile).
    steps(m, secondsToTicks(GLOBAL.heroToggleCooldown));
    expect(m.applyCommand(ATT, { t: 'heroMode', on: false }).ok).toBe(true);
    steps(m, secondsToTicks(GLOBAL.heroExitDelay) + 1);
    expect(h.controlled).toBe(false);
    // Entering again right after the exit request is within 3 s.
    expect(m.applyCommand(ATT, { t: 'heroMode', on: true })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
  });

  it('the damage multiplier follows HERO.playerDamageMult / aiDamageMult', () => {
    const m = battle();
    const h = heroOf(m.world, ATT)!;
    expect(heroModeMult(h)).toBe(HERO.aiDamageMult);
    m.applyCommand(ATT, { t: 'heroMode', on: true });
    expect(heroModeMult(h)).toBe(HERO.playerDamageMult);
    steps(m, secondsToTicks(GLOBAL.heroToggleCooldown));
    m.applyCommand(ATT, { t: 'heroMode', on: false });
    expect(heroModeMult(h)).toBe(HERO.playerDamageMult);
    steps(m, secondsToTicks(GLOBAL.heroExitDelay) + 1);
    expect(heroModeMult(h)).toBe(HERO.aiDamageMult);
  });

  it('entering is denied while the hero is dead; death forces commander mode', () => {
    const m = battle();
    m.applyCommand(ATT, { t: 'heroMode', on: true });
    const h = heroOf(m.world, ATT)!;
    applyDamage(m.world, h, 1e6, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    m.step();
    expect(m.world.heroes.slots[ATT].mode.on).toBe(false);
    steps(m, secondsToTicks(GLOBAL.heroToggleCooldown));
    expect(m.applyCommand(ATT, { t: 'heroMode', on: true })).toEqual({ ok: false, reason: 'dead' });
  });
});
