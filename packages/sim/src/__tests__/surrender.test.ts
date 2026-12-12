import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@siege/shared';
import { createMatch, type BotController, type BotDifficulty } from '../match/match';
import { setPhase } from './helpers';

function started(botFactory?: Parameters<typeof createMatch>[0]['botFactory']) {
  const m = createMatch({ seed: 4, firstAttacker: 0, botFactory, techLocks: false });
  m.start();
  return m;
}

describe('surrender (TECH_PLAN §5.12)', () => {
  it('surrenderMatch is rejected in round 1 and accepted from round 2', () => {
    const m = started();
    for (const phase of ['PREP', 'BATTLE', 'ROUND_END'] as const) {
      setPhase(m, phase);
      expect(m.applyCommand(0, { t: 'surrenderMatch' })).toEqual({ ok: false, reason: 'round' });
    }
    expect(m.result).toBeNull();
    m.round = 2;
    setPhase(m, 'PREP');
    expect(m.applyCommand(0, { t: 'surrenderMatch' }).ok).toBe(true);
    expect(m.phase).toBe('MATCH_END');
    expect(m.result).toMatchObject({ winner: 1, reason: 'surrender' });
    expect(m.drainEvents().some((e) => e.t === 'match_end' && e.winner === 1)).toBe(true);
    // Nothing is accepted after the match ended.
    expect(m.applyCommand(1, { t: 'surrenderMatch' })).toEqual({ ok: false, reason: 'phase' });
  });

  it('surrenderRound gives the round to the opponent (BATTLE / OVERTIME only)', () => {
    const m = started();
    expect(m.applyCommand(1, { t: 'surrenderRound' })).toEqual({ ok: false, reason: 'phase' });
    setPhase(m, 'OVERTIME');
    expect(m.applyCommand(1, { t: 'surrenderRound' }).ok).toBe(true);
    expect(m.phase).toBe('ROUND_END');
    expect(m.rounds[0]).toMatchObject({ winner: 0, reason: 'surrender' });
    expect(m.score).toEqual([1, 0]);
  });
});

describe('disconnect hooks (TECH_PLAN §5.12)', () => {
  it('setControlledByBot hands the slot to a bot that gets the view every 2 ticks', () => {
    const calls: { tick: number; view: PlayerView }[] = [];
    const made: BotDifficulty[] = [];
    const m = started((player, difficulty) => {
      made.push(difficulty);
      const bot: BotController = {
        update(view, tick) {
          calls.push({ tick, view });
          return {
            commands: calls.length === 1 ? [{ t: 'pickHero', heroClass: 'archer' }] : [],
            heroInputs: [],
          };
        },
      };
      expect(player).toBe(1);
      return bot;
    });
    m.setControlledByBot(1, 'easy');
    expect(m.controlledByBot(1)).toBe('easy');
    expect(made).toEqual(['easy']);
    for (let i = 0; i < 10; i++) m.step();
    expect(calls).toHaveLength(5);
    expect(calls.every((c) => c.tick % 2 === 0)).toBe(true);
    expect(calls[0]!.view.you).toBe(1);
    expect(calls[0]!.view.side).toBe('DEF');
    expect(m.heroPick[1]).toBe('archer');
    m.setControlledByBot(1, null);
    expect(m.controlledByBot(1)).toBeNull();
    for (let i = 0; i < 10; i++) m.step();
    expect(calls).toHaveLength(5);
  });

  it('forfeit after the grace period loses the match; abort has no winner', () => {
    const a = started();
    a.forfeit(0);
    expect(a.result).toMatchObject({ winner: 1, reason: 'disconnect' });
    const b = started();
    b.abort();
    expect(b.result).toMatchObject({ winner: null, reason: 'aborted' });
    expect(b.phase).toBe('MATCH_END');
  });
});
