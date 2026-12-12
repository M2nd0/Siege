import { describe, expect, it } from 'vitest';
import { BOT, type BotLevel, type PlayerIdx, type ViewEntity } from '@siege/shared';
import { BotPlayer, createMatch, secondsToTicks, spawnGroup, type Match } from '../index';
import { placeNear, setPhase } from './helpers';

/** A match in BATTLE where ATT owns a Supply Camp at the base zone (placed in PREP). */
function setup(seed = 3): { match: Match; camp: { x: number; z: number } } {
  const match = createMatch({ seed, firstAttacker: 0 });
  match.start();
  setPhase(match, 'PREP');
  const w = match.world;
  w.economy.ATT.gold = 2000;
  const s = placeNear(w, 'supplyCamp', 'ATT', 232, 108);
  const camp = { x: s.pos.x, z: s.pos.z };
  setPhase(match, 'BATTLE');
  return { match, camp };
}

function steps(match: Match, n: number): void {
  for (let i = 0; i < n; i++) {
    match.step();
    match.drainEvents();
  }
}

/** Updates a bot repeatedly over `seconds` and returns what it sent. */
function think(
  bot: BotPlayer,
  match: Match,
  player: PlayerIdx,
  seconds: number,
): ReturnType<BotPlayer['update']>['commands'] {
  const out: ReturnType<BotPlayer['update']>['commands'] = [];
  const t0 = match.world.tick;
  for (let t = 0; t < secondsToTicks(seconds); t += BOT.thinkEveryTicks) {
    const r = bot.update(match.viewFor(player), t0 + t);
    for (const c of r.commands) {
      out.push(c);
      bot.onResult(c, { ok: true });
    }
  }
  return out;
}

describe('C3-2 ATT raid response (v1.1 §7)', () => {
  const raiders = (match: Match, camp: { x: number; z: number }): void => {
    spawnGroup(match.world, 'footman', 'DEF', camp.x - 10, camp.z, 3, 2);
    // Idle ATT units 40 m away, not in a wave.
    spawnGroup(match.world, 'swordsman', 'ATT', camp.x - 40, camp.z - 10, 4, 2);
    steps(match, 5);
  };
  const orderAtRaiders = (
    cmds: ReturnType<typeof think>,
    camp: { x: number; z: number },
  ): boolean =>
    cmds.some(
      (c) =>
        c.t === 'order' &&
        c.kind === 'attackMove' &&
        c.unitIds.length >= 4 &&
        Math.hypot(c.point!.x - camp.x, c.point!.z - camp.z) <= 25,
    );

  it('Easy does nothing', () => {
    const { match, camp } = setup();
    raiders(match, camp);
    const cmds = think(new BotPlayer(0, 'easy', { seed: 1 }), match, 0, 10);
    expect(orderAtRaiders(cmds, camp)).toBe(false);
  });

  it('Medium sends the idle units nearby back; its hero is not pulled', () => {
    const { match, camp } = setup();
    raiders(match, camp);
    const bot = new BotPlayer(0, 'medium', { seed: 1 });
    const cmds = think(bot, match, 0, 10);
    expect(orderAtRaiders(cmds, camp)).toBe(true);
    expect(bot.heroGoalNow()).toBeNull();
  });

  it('Hard also pulls the hero back', () => {
    const { match, camp } = setup();
    raiders(match, camp);
    const bot = new BotPlayer(0, 'hard', { seed: 1 });
    const cmds = think(bot, match, 0, 10);
    expect(orderAtRaiders(cmds, camp)).toBe(true);
    const g = bot.heroGoalNow();
    expect(g).not.toBeNull();
    expect(Math.hypot(g!.x - camp.x, g!.z - camp.z)).toBeLessThanOrEqual(BOT.raid.radius);
  });

  it('no raiders, no response', () => {
    const { match, camp } = setup();
    spawnGroup(match.world, 'swordsman', 'ATT', camp.x - 40, camp.z - 10, 4, 2);
    steps(match, 5);
    const bot = new BotPlayer(0, 'hard', { seed: 1 });
    expect(orderAtRaiders(think(bot, match, 0, 10), camp)).toBe(false);
    expect(bot.heroGoalNow()).toBeNull();
  });
});

describe('C3-2 Hard DEF raids on a forward Lumber Camp (v1.1 §7)', () => {
  const lumber = (x: number, z: number): ViewEntity => ({
    id: 999_001 as ViewEntity['id'],
    kind: 'Structure',
    type: 'lumberCamp',
    side: 'ATT',
    x,
    y: 0,
    z,
    yaw: 0,
    hp: 700,
    maxHp: 700,
    layer: 0,
    state: 0,
    flags: 0,
  });

  /** Runs `seconds` of BATTLE thinks of a DEF bot that has the camp in its view; returns raid starts. */
  function raids(level: BotLevel, seed: number, withDefenders: boolean): number[] {
    const { match } = setup(seed);
    const bot = new BotPlayer(1, level, { seed });
    const starts: number[] = [];
    let on = false;
    const t0 = match.world.tick;
    for (let t = 0; t < secondsToTicks(450); t += BOT.thinkEveryTicks) {
      const v = match.viewFor(1);
      v.entities.push(lumber(190, 110));
      if (withDefenders) {
        v.entities.push({
          ...lumber(194, 110),
          id: 999_002 as ViewEntity['id'],
          kind: 'Unit',
          type: 'swordsman',
        });
      }
      const r = bot.update(v, t0 + t);
      for (const c of r.commands) bot.onResult(c, { ok: true });
      const g = bot.heroGoalNow();
      if (g && !on) starts.push(t / secondsToTicks(1));
      on = g !== null;
    }
    return starts;
  }

  it('happens rarely: at most once per round, never before the minimum time, never on Medium', () => {
    let total = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = raids('hard', seed, false);
      expect(s.length).toBeLessThanOrEqual(1);
      for (const t of s) expect(t).toBeGreaterThanOrEqual(BOT.raid.minElapsed);
      total += s.length;
      expect(raids('medium', seed, false)).toEqual([]);
    }
    expect(total).toBeGreaterThanOrEqual(1);
    expect(total).toBeLessThan(12);
  }, 120_000);

  it('never raids while ATT units stand at the camp', () => {
    for (let seed = 1; seed <= 12; seed++) expect(raids('hard', seed, true)).toEqual([]);
  }, 120_000);
});
