import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BOT,
  ECONOMY,
  GLOBAL,
  STRUCTURE_STATS,
  UNIT_STATS,
  type BotWavePreset,
  type Command,
  type PlayerView,
} from '@siege/shared';
import {
  BotPlayer,
  LAYOUTS,
  ROUTE_TOWERS,
  ROUTE_TRAPS,
  createMatch,
  startingForces,
} from '../index';

describe('BotPlayer (TECH_PLAN §12.1–12.3, P5-1)', () => {
  it('only reads PlayerView (type level)', () => {
    expectTypeOf<Parameters<BotPlayer['update']>>().toEqualTypeOf<
      [view: PlayerView, nowTick: number]
    >();
    expectTypeOf<Parameters<BotPlayer['update']>[0]>().toEqualTypeOf<PlayerView>();
  });

  it('backs off for 5 s after two rejected commands in a row (§12.3)', () => {
    const match = createMatch({ seed: 3, firstAttacker: 0 });
    match.start();
    const bot = new BotPlayer(0, 'hard', { seed: 3 });
    const view = match.viewFor(0);
    const first = bot.update(view, view.tick);
    expect(first.commands.length).toBe(1);
    const bad: Command = { t: 'ready' };
    bot.onResult(bad, { ok: false, reason: 'test' });
    bot.onResult(bad, { ok: false, reason: 'test' });
    for (let t = 2; t < 100; t += 2) {
      expect(bot.update({ ...view, tick: view.tick + t }, view.tick + t).commands).toEqual([]);
    }
    expect(bot.update({ ...view, tick: view.tick + 102 }, view.tick + 102).commands.length).toBe(1);
  });

  it('layouts A/B/C are valid placements within the DEF start budget', () => {
    for (const [name, items] of Object.entries(LAYOUTS)) {
      const cost = items.reduce((g, i) => g + STRUCTURE_STATS[i.type].cost, 0);
      expect(cost, name).toBeLessThanOrEqual(ECONOMY.startBudget.DEF);
      // Geometry only; tech order of the layouts comes with the bot build orders (C3-1).
      const match = createMatch({ seed: 1, firstAttacker: 0, techLocks: false });
      match.start();
      const extra = name === 'A' ? [] : [...ROUTE_TRAPS.R1, ...ROUTE_TRAPS.R2, ...ROUTE_TRAPS.R3];
      const towers =
        name === 'C' ? [...ROUTE_TOWERS.R1, ...ROUTE_TOWERS.R2, ...ROUTE_TOWERS.R3] : [];
      for (const it of [...items, ...towers, ...extra]) {
        match.world.economy.DEF.gold = 10_000;
        const r = match.applyCommand(1, {
          t: 'place',
          structureType: it.type,
          cell: it.cell,
          rot: it.rot,
        });
        expect(r, `${name} ${it.type}@${it.cell.x},${it.cell.z}`).toEqual(
          expect.objectContaining({ ok: true }),
        );
      }
    }
  });

  it('starting forces stay within the budget and the wave size, sappers first', () => {
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const preset: BotWavePreset = BOT.levels[level].attPresets[0]!;
      const budget = ECONOMY.startBudget.ATT * BOT.prepSpendFraction;
      const f = startingForces(preset, budget);
      const n = Object.values(f).reduce((a, b) => a + (b ?? 0), 0);
      const cost = Object.entries(f).reduce(
        (g, [t, c]) => g + UNIT_STATS[t as keyof typeof UNIT_STATS].cost * (c ?? 0),
        0,
      );
      expect(cost).toBeLessThanOrEqual(budget);
      expect(cost).toBeGreaterThan(budget - 130);
      expect(n).toBeLessThanOrEqual(GLOBAL.maxWaveSize);
      if (preset.route === 'R3') expect(f.sapper ?? 0).toBeGreaterThanOrEqual(1);
      // Presets only use the routes of the difficulty (§12.2 "ATT routes used").
      for (const p of BOT.levels[level].attPresets)
        expect(BOT.levels[level].attRoutes).toContain(p.route);
    }
  });
});
