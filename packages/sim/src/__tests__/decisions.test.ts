import { describe, expect, it } from 'vitest';
import { HERO, type EntityId, type PlayerIdx } from '@siege/shared';
import { createMatch, type Match } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { getWave } from '../waves/waves';
import type { UnitEntity } from '../world/entities';
import { setPhase } from './helpers';

function started(): Match {
  // Tech locks off: the hero building is not needed here (the building rule has its own test).
  const m = createMatch({ seed: 9, firstAttacker: 0, humanWaves: true, techLocks: false });
  m.start();
  return m;
}

/** Skips the rest of the round: PREP → COUNTDOWN → BATTLE → ROUND_END → next PREP. */
function finishRound(m: Match): void {
  const round = m.round;
  for (let i = 0; i < 20000 && m.round === round; i++) {
    if (m.phaseTicksLeft > 1) m.phaseTicksLeft = 1;
    m.step();
  }
  expect(m.round).toBe(round + 1);
  expect(m.phase).toBe('PREP');
}

const toCountdown = (m: Match): void => {
  m.applyCommand(0, { t: 'ready' });
  m.applyCommand(1, { t: 'ready' });
  expect(m.phase).toBe('COUNTDOWN');
};

describe('hero pick persistence (TECH_PLAN §5.11)', () => {
  it('no hero without a purchase; the purchase lasts one round (DECISIONS 2026-12-02)', () => {
    const m = started();
    m.applyCommand(0, { t: 'pickHero', heroClass: 'thief' });
    toCountdown(m);
    expect(m.heroPick).toEqual(['thief', null]);
    finishRound(m);
    expect(m.viewFor(0).heroPicks.own).toBeNull();
    m.world.economy[m.sideOf(1)].gold = HERO.cost - 1;
    expect(m.applyCommand(1, { t: 'pickHero', heroClass: 'mage' }).ok).toBe(false);
    toCountdown(m);
    expect(m.heroPick).toEqual([null, null]);
  });

  it('a new round starts without a hero; one hero at a time, no class switching', () => {
    const m = started();
    expect(m.applyCommand(1, { t: 'pickHero', heroClass: 'archer' }).ok).toBe(true);
    expect(m.applyCommand(1, { t: 'pickHero', heroClass: 'knight' })).toEqual({
      ok: false,
      reason: 'already',
    });
    toCountdown(m);
    finishRound(m);
    expect(m.heroPick[1]).toBeNull();
    expect(m.applyCommand(1, { t: 'pickHero', heroClass: 'knight' }).ok).toBe(true);
    toCountdown(m);
    expect(m.heroPick[1]).toBe('knight');
  });

  it('with tech locks on, a hero needs its finished building', () => {
    const m = createMatch({ seed: 9, firstAttacker: 0, humanWaves: true });
    m.start();
    expect(m.applyCommand(0, { t: 'pickHero', heroClass: 'knight' })).toEqual({
      ok: false,
      reason: 'building',
    });
  });
});

describe('waves emptied by direct orders (TECH_PLAN §5.7)', () => {
  const ATT: PlayerIdx = 0;

  function waveOf(m: Match, n: number): { id: number; units: UnitEntity[] } {
    setPhase(m, 'BATTLE');
    const at = m.world.map.def.attackerSpawn;
    const units = Array.from({ length: n }, (_, i) =>
      spawnUnit(m.world, 'swordsman', 'ATT', at.x + i, at.z),
    );
    const r = m.applyCommand(ATT, { t: 'sendWave', unitIds: units.map((u) => u.id), route: 'R1' });
    expect(r.ok).toBe(true);
    return { id: r.ok ? r.id! : 0, units };
  }

  const order = (m: Match, ids: EntityId[]) =>
    expect(m.applyCommand(ATT, { t: 'order', unitIds: ids, kind: 'stop' }).ok).toBe(true);

  function stepAndCollect(m: Match, n = 3) {
    const g0 = m.world.economy.DEF.gold;
    m.world.economy.DEF.incomeAcc = -1e9; // isolate bounties from income
    const ev = [];
    for (let i = 0; i < n; i++) {
      m.step();
      ev.push(...m.drainEvents());
    }
    return { ev, bounty: m.world.economy.DEF.gold - g0 };
  }

  it('all units ordered away: the wave dissolves, no repel bounty', () => {
    const m = started();
    const w = waveOf(m, 3);
    order(
      m,
      w.units.map((u) => u.id),
    );
    const { ev, bounty } = stepAndCollect(m);
    expect(ev.some((e) => e.t === 'wave_dissolved' && e.waveId === w.id)).toBe(true);
    expect(ev.some((e) => e.t === 'wave_repelled')).toBe(false);
    expect(bounty).toBe(0);
    expect(getWave(m.world, w.id)).toBeNull();
  });

  it('some ordered away, the rest killed: dissolved, not repelled', () => {
    const m = started();
    const w = waveOf(m, 3);
    order(m, [w.units[0]!.id]);
    w.units[1]!.alive = false;
    w.units[2]!.alive = false;
    const { ev, bounty } = stepAndCollect(m);
    expect(ev.some((e) => e.t === 'wave_repelled')).toBe(false);
    expect(bounty).toBe(0);
    // The ordered unit is a free unit now and can be sent again.
    expect(w.units[0]!.waveId).toBe(0);
  });

  it('every unit died: repelled, no repel bounty any more (kill bounty instead)', () => {
    const m = started();
    const w = waveOf(m, 3);
    for (const u of w.units) u.alive = false;
    const { ev, bounty } = stepAndCollect(m);
    expect(ev.some((e) => e.t === 'wave_repelled' && e.waveId === w.id)).toBe(true);
    expect(ev.some((e) => e.t === 'wave_dissolved')).toBe(false);
    expect(bounty).toBe(0);
  });
});
