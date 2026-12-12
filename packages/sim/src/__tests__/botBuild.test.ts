import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUILDINGS,
  isBuildingType,
  type BotLevel,
  type BuildingType,
  type Command,
  type CommandResult,
  type PlayerIdx,
} from '@siege/shared';
import { BotPlayer, createMatch, type Match } from '../index';

interface RoundLog {
  match: Match;
  /** Rejected commands per bot player: command type + reason. */
  failed: Record<PlayerIdx, string[]>;
  /** Back-off windows entered per player (2 invalid commands in a row). */
  backoffs: Record<PlayerIdx, number>;
  /** Buildings placed by each player (accepted `place` commands). */
  placed: Record<PlayerIdx, BuildingType[]>;
  attacker: PlayerIdx;
}

/** Plays one full round with `levels[p]` as the bot of player p (player 0 attacks). */
function playRound(levels: Record<PlayerIdx, BotLevel>, seed: number): RoundLog {
  const log: RoundLog = {
    match: null as unknown as Match,
    failed: { 0: [], 1: [] },
    backoffs: { 0: 0, 1: 0 },
    placed: { 0: [], 1: [] },
    attacker: 0,
  };
  const match = createMatch({
    seed,
    firstAttacker: 0,
    botFactory: (p, d) => {
      const bot = new BotPlayer(p, d, { seed });
      const onResult = bot.onResult.bind(bot);
      let was = false;
      bot.onResult = (cmd: Command, res: CommandResult): void => {
        onResult(cmd, res);
        if (!res.ok) log.failed[p].push(`${cmd.t}:${res.reason}`);
        else if (cmd.t === 'place' && isBuildingType(cmd.structureType))
          log.placed[p].push(cmd.structureType);
        const now = bot.backingOff(match.world.tick);
        if (now && !was) log.backoffs[p]++;
        was = now;
      };
      return bot;
    },
  });
  log.match = match;
  match.setControlledByBot(0, levels[0]);
  match.setControlledByBot(1, levels[1]);
  match.start();
  while (match.phase !== 'MATCH_END' && match.rounds.length < 1) {
    match.step();
    match.drainEvents();
  }
  return log;
}

describe('C3-1 bot build orders and economy (v1.1 §7)', () => {
  const levels: BotLevel[] = ['easy', 'medium', 'hard'];
  for (const lvl of levels) {
    it(`${lvl} ATT finishes a full round, builds its economy and never hits an invalid-command back-off`, () => {
      const r = playRound({ 0: lvl, 1: 'easy' }, 7);
      expect(r.match.rounds.length).toBe(1);
      expect(r.backoffs[0], r.failed[0].join(',')).toBe(0);
      const econ = r.placed[0].filter((t) => BUILDINGS[t].role === 'economy');
      expect(econ.length).toBeGreaterThanOrEqual(lvl === 'medium' ? 4 : 2);
      expect(r.placed[0]).toContain('armory');
      // Economy buildings cost 3x: Hard ATT reaches the Siege Workshop late (DECISIONS, 1 s production).
      if (lvl === 'medium') expect(r.placed[0]).toContain('siegeWorkshop');
      appendFileSync(
        process.env.DBG_OUT ?? '/dev/null',
        `${lvl} ATT placed ${r.placed[0].join(',')} failed ${r.failed[0].join(',')}\n`,
      );
    }, 120_000);
    it(`${lvl} DEF finishes a full round, builds its economy and never hits an invalid-command back-off`, () => {
      const r = playRound({ 0: 'easy', 1: lvl }, 7);
      expect(r.match.rounds.length).toBe(1);
      expect(r.backoffs[1], r.failed[1].join(',')).toBe(0);
      const econ = r.placed[1].filter((t) => BUILDINGS[t].role === 'economy');
      expect(econ.length).toBeGreaterThanOrEqual(2);
      appendFileSync(
        process.env.DBG_OUT ?? '/dev/null',
        `${lvl} DEF placed ${r.placed[1].join(',')} failed ${r.failed[1].join(',')}\n`,
      );
    }, 120_000);
  }
});
