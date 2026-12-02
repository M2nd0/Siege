import { describe, expect, it } from 'vitest';
import { type EntityId, type PlayerIdx } from '@siege/shared';
import { createMatch, type Match } from '../match/match';
import { spawnUnit } from '../units/spawn';
import { getWave } from '../waves/waves';
import type { UnitEntity } from '../world/entities';
import { setPhase } from './helpers';

function started(): Match {
  const m = createMatch({ seed: 9, firstAttacker: 0, humanWaves: true });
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
  it('Knight is the default only for a player who never picked in this match', () => {
    const m = started();
    m.applyCommand(0, { t: 'pickHero', heroClass: 'thief' });
    toCountdown(m);
    expect(m.heroPick).toEqual(['thief', 'knight']);
    finishRound(m);
    expect(m.viewFor(0).heroPicks.own).toBe('thief');
    // Round 2: P1 picks for the first time; P0 picks nothing and keeps the preselected class.
    m.applyCommand(1, { t: 'pickHero', heroClass: 'mage' });
    toCountdown(m);
    expect(m.heroPick).toEqual(['thief', 'mage']);
    finishRound(m);
    // Round 3: nobody picks; both keep their round-2 class (no fallback to Knight).
    expect(m.viewFor(1).heroPicks.own).toBe('mage');
    toCountdown(m);
    expect(m.heroPick).toEqual(['thief', 'mage']);
  });

  it('a class changed in a later PREP replaces the preselection', () => {
    const m = started();
    m.applyCommand(1, { t: 'pickHero', heroClass: 'archer' });
    toCountdown(m);
    finishRound(m);
    m.applyCommand(1, { t: 'pickHero', heroClass: 'knight' });
    toCountdown(m);
    expect(m.heroPick[1]).toBe('knight');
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
