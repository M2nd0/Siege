import { describe, expect, it } from 'vitest';
import { GLOBAL, type Phase, type PlayerIdx } from '@siege/shared';
import { decideMatchWinner, isMatchOver } from '../match/flow';
import { createMatch, type Match } from '../match/match';
import { secondsToTicks } from '../time';
import { getCore } from '../world/world';

function stepUntil(m: Match, pred: () => boolean, max = 20000): void {
  for (let i = 0; i < max; i++) {
    if (pred()) return;
    m.step();
  }
  throw new Error(`condition not reached (phase ${m.phase})`);
}

/** Plays the current round to its end with `winner` winning, then waits out ROUND_END. */
function playRound(m: Match, winner: PlayerIdx): void {
  const round = m.round;
  m.applyCommand(0, { t: 'ready' });
  m.applyCommand(1, { t: 'ready' });
  stepUntil(m, () => m.phase === 'BATTLE');
  if (m.attacker() === winner) {
    m.world.coreDestroyed = true;
  } else {
    m.phaseTicksLeft = 1;
  }
  stepUntil(m, () => m.phase === 'ROUND_END');
  expect(m.rounds.at(-1)?.winner).toBe(winner);
  stepUntil(m, () => m.phase === 'MATCH_END' || (m.phase === 'PREP' && m.round === round + 1));
}

function newMatch(): Match {
  const m = createMatch({ seed: 3, firstAttacker: 0, humanWaves: true, techLocks: false });
  m.start();
  return m;
}

describe('match flow (TECH_PLAN §5.11)', () => {
  it('runs PREP 90 s → COUNTDOWN 3 s → BATTLE 600 s → ROUND_END 6 s with the right durations', () => {
    const m = newMatch();
    expect(m.phase).toBe('PREP');
    const seen: [Phase, number][] = [];
    let last = m.phase;
    let since = 0;
    for (let i = 0; i < secondsToTicks(90 + 3 + 600 + 6) + 5 && m.round === 1; i++) {
      m.step();
      since++;
      if (m.phase !== last) {
        seen.push([last, since]);
        last = m.phase;
        since = 0;
      }
    }
    expect(seen).toEqual([
      ['PREP', secondsToTicks(GLOBAL.prepSeconds)],
      ['COUNTDOWN', secondsToTicks(GLOBAL.countdownSeconds)],
      ['BATTLE', secondsToTicks(GLOBAL.battleSeconds)],
      ['ROUND_END', secondsToTicks(GLOBAL.roundEndSeconds)],
    ]);
    expect(m.rounds[0]).toMatchObject({ winner: 1, reason: 'time', attacker: 0 });
    expect(m.round).toBe(2);
    expect(m.phase).toBe('PREP');
  });

  it('PREP ends early when both players are ready', () => {
    const m = newMatch();
    expect(m.applyCommand(0, { t: 'ready' }).ok).toBe(true);
    m.step();
    expect(m.phase).toBe('PREP');
    expect(m.applyCommand(1, { t: 'ready' }).ok).toBe(true);
    expect(m.phase).toBe('COUNTDOWN');
    // All input is locked in COUNTDOWN.
    expect(m.applyCommand(0, { t: 'buyUnits', unitType: 'swordsman', count: 1 })).toEqual({
      ok: false,
      reason: 'phase',
    });
  });

  it('ATT wins immediately when the core falls', () => {
    const m = newMatch();
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    stepUntil(m, () => m.phase === 'BATTLE');
    m.world.coreDestroyed = true;
    m.step();
    expect(m.phase).toBe('ROUND_END');
    expect(m.rounds[0]).toMatchObject({ winner: 0, reason: 'core' });
    expect(m.score).toEqual([1, 0]);
  });

  it('2:0 ends the match after round 2', () => {
    const m = newMatch();
    playRound(m, 0);
    expect(m.phase).toBe('PREP');
    playRound(m, 0);
    expect(m.phase).toBe('MATCH_END');
    expect(m.result).toMatchObject({ winner: 0, reason: 'score', score: [2, 0] });
    expect(m.rounds).toHaveLength(2);
  });

  it('2:1 continues; 3:2 ends after 5 rounds', () => {
    const m = newMatch();
    playRound(m, 0);
    playRound(m, 1);
    playRound(m, 0);
    expect(m.score).toEqual([2, 1]);
    expect(m.phase).toBe('PREP');
    expect(m.round).toBe(4);
    playRound(m, 1);
    expect(m.phase).toBe('PREP');
    playRound(m, 0);
    expect(m.phase).toBe('MATCH_END');
    expect(m.result).toMatchObject({ winner: 0, reason: 'rounds', score: [3, 2] });
    expect(m.rounds).toHaveLength(5);
  });

  it('roles: rounds 1, 3, 5 have the first attacker; 2 and 4 swap', () => {
    const m = newMatch();
    const atts: PlayerIdx[] = [];
    for (const w of [0, 1, 0, 1, 0] as const) {
      atts.push(m.attacker());
      expect(m.sideOf(m.attacker())).toBe('ATT');
      playRound(m, w);
    }
    expect(atts).toEqual([0, 1, 0, 1, 0]);
    expect(m.rounds.map((r) => r.attacker)).toEqual([0, 1, 0, 1, 0]);
  });

  it('first attacker is a seeded coin flip unless given', () => {
    const picks = new Set<number>();
    for (let s = 1; s <= 20; s++) picks.add(createMatch({ seed: s }).firstAttacker);
    expect(picks).toEqual(new Set([0, 1]));
    expect(createMatch({ seed: 5 }).firstAttacker).toBe(createMatch({ seed: 5 }).firstAttacker);
    expect(createMatch({ seed: 5, firstAttacker: 1 }).sideOf(1)).toBe('ATT');
  });

  it('between rounds: entities removed, map reset, economies reset; ids never reused; templates persist', () => {
    const m = newMatch();
    const tpl = { units: { swordsman: 2 }, route: 'R1', target: 'core' } as const;
    expect(m.applyCommand(0, { t: 'saveTemplate', slot: 0, template: tpl }).ok).toBe(true);
    expect(m.applyCommand(0, { t: 'buyUnits', unitType: 'swordsman', count: 3 }).ok).toBe(true);
    expect(
      m.applyCommand(1, {
        t: 'place',
        structureType: 'arrowTower',
        cell: { x: 85, z: 100 },
        rot: 0,
      }).ok,
    ).toBe(true);
    const maxId = Math.max(...m.world.entities.keys());
    getCore(m.world).hp = 100;
    playRound(m, 1);
    const w = m.world;
    expect([...w.entities.values()].some((e) => e.kind === 'Unit')).toBe(false);
    expect([...w.entities.values()].some((e) => e.kind === 'Structure' && e.mapKey === null)).toBe(
      false,
    );
    expect(getCore(w).hp).toBe(getCore(w).maxHp);
    expect(Math.min(...w.entities.keys())).toBeGreaterThan(maxId);
    expect(w.economy.ATT.gold).toBe(600);
    expect(w.economy.DEF.gold).toBe(900);
    expect(w.waves.templates[0][0]).toEqual(tpl);
    expect(m.sideOf(0)).toBe('DEF');
  });

  it('hero pick: hidden from the enemy in PREP, revealed in COUNTDOWN, bought again each round', () => {
    const m = newMatch();
    expect(m.applyCommand(0, { t: 'pickHero', heroClass: 'mage' }).ok).toBe(true);
    expect(m.viewFor(0).heroPicks.own).toBe('mage');
    expect(m.viewFor(1).heroPicks.enemy).toBeNull();
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    expect(m.viewFor(1).heroPicks).toEqual({ own: null, enemy: 'mage' });
    m.phaseTicksLeft = 1;
    m.step();
    m.phaseTicksLeft = 1;
    m.step();
    stepUntil(m, () => m.phase === 'PREP');
    expect(m.viewFor(0).heroPicks.own).toBeNull();
    expect(m.viewFor(1).heroPicks.enemy).toBeNull();
  });
});

describe('overtime (TECH_PLAN §5.11)', () => {
  function toBattleEnd(m: Match, coreFrac: number): void {
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    stepUntil(m, () => m.phase === 'BATTLE');
    const core = getCore(m.world);
    core.hp = core.maxHp * coreFrac;
    m.world.economy.DEF.gold = 0; // no repairs
    m.phaseTicksLeft = 1;
    m.step();
  }

  it('starts only if core HP < 25 % at BATTLE 0:00', () => {
    const a = newMatch();
    toBattleEnd(a, 0.24);
    expect(a.phase).toBe('OVERTIME');
    expect(a.phaseTicksLeft).toBe(secondsToTicks(GLOBAL.overtimeSeconds));
    const b = newMatch();
    toBattleEnd(b, 0.25);
    expect(b.phase).toBe('ROUND_END');
    expect(b.rounds[0]).toMatchObject({ winner: 1, reason: 'time', overtime: false });
  });

  it('happens at most once: OVERTIME timing out ends the round for DEF', () => {
    const m = newMatch();
    toBattleEnd(m, 0.1);
    expect(m.phase).toBe('OVERTIME');
    stepUntil(m, () => m.phase !== 'OVERTIME');
    expect(m.phase).toBe('ROUND_END');
    expect(m.rounds[0]).toMatchObject({ winner: 1, reason: 'time', overtime: true });
  });

  it('OVERTIME blocks towers and walls but allows traps, guards and repairs', () => {
    const m = newMatch();
    toBattleEnd(m, 0.1);
    m.world.economy.DEF.gold = 1000;
    const place = (structureType: 'arrowTower' | 'spikes') =>
      m.applyCommand(1, { t: 'place', structureType, cell: { x: 85, z: 100 }, rot: 0 });
    expect(place('arrowTower')).toEqual({ ok: false, reason: 'overtime' });
    expect(place('spikes').ok).toBe(true);
    expect(
      m.applyCommand(1, { t: 'buyGuard', guardType: 'footman', count: 1, spawn: 'core' }).ok,
    ).toBe(true);
    expect(m.applyCommand(1, { t: 'repair', id: m.world.coreId }).ok).toBe(true);
  });
});

describe('match winner and tie-break (TECH_PLAN §5.11, §18.12)', () => {
  it('isMatchOver: lead of 2 or 5 rounds', () => {
    expect(isMatchOver([2, 0], 2)).toBe(true);
    expect(isMatchOver([2, 1], 3)).toBe(false);
    expect(isMatchOver([3, 1], 4)).toBe(true);
    expect(isMatchOver([2, 2], 4)).toBe(false);
    expect(isMatchOver([3, 2], 5)).toBe(true);
  });

  it('decideMatchWinner: score, then core damage, then P0', () => {
    expect(decideMatchWinner([3, 2], [0, 9999])).toEqual({ winner: 0, reason: 'rounds' });
    expect(decideMatchWinner([0, 2], [0, 0])).toEqual({ winner: 1, reason: 'score' });
    expect(decideMatchWinner([2, 2], [100, 250])).toEqual({ winner: 1, reason: 'tiebreak' });
    expect(decideMatchWinner([2, 2], [300, 250])).toEqual({ winner: 0, reason: 'tiebreak' });
    expect(decideMatchWinner([2, 2], [250, 250])).toEqual({ winner: 0, reason: 'tiebreak' });
  });

  it('core damage dealt is tracked per attacker', () => {
    const m = newMatch();
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    stepUntil(m, () => m.phase === 'BATTLE');
    m.world.events.push({ t: 'damage', id: m.world.coreId, sourceId: 0, amount: 120, x: 0, z: 0 });
    m.phaseTicksLeft = 1;
    m.step();
    expect(m.rounds[0]!.coreDamage).toBe(120);
    expect(m.coreDamage).toEqual([120, 0]);
  });
});
