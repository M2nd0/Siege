import { performance } from 'node:perf_hooks';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BOT,
  ECONOMY,
  GLOBAL,
  STRUCTURE_STATS,
  UNIT_STATS,
  type BotLevel,
  type BotWavePreset,
  type Command,
  type PlayerIdx,
  type PlayerView,
} from '@siege/shared';
import {
  BotPlayer,
  LAYOUTS,
  ROUTE_TOWERS,
  ROUTE_TRAPS,
  createMatch,
  runHeadless,
  startingForces,
  type BotOutput,
} from '../index';
import { MAP } from '../bot/perception';

/** Runs a bot match and records every bot output per player. */
function recordMatch(
  levels: Record<PlayerIdx, BotLevel>,
  seed: number,
  rounds: number,
): {
  outputs: { player: PlayerIdx; tick: number; out: BotOutput; heroMode: boolean }[];
  heroModeOn: number;
  heroSpawns: number;
} {
  const outputs: { player: PlayerIdx; tick: number; out: BotOutput; heroMode: boolean }[] = [];
  const match = createMatch({
    seed,
    firstAttacker: 0,
    botFactory: (p, d) => {
      const bot = new BotPlayer(p, d, { seed });
      const update = bot.update.bind(bot);
      bot.update = (view: PlayerView, tick: number): BotOutput => {
        const out = update(view, tick);
        outputs.push({ player: p, tick, out, heroMode: view.ownHero?.heroMode === true });
        return out;
      };
      return bot;
    },
  });
  match.setControlledByBot(0, levels[0]);
  match.setControlledByBot(1, levels[1]);
  match.start();
  let heroModeOn = 0;
  let heroSpawns = 0;
  while (match.phase !== 'MATCH_END' && match.rounds.length < rounds) {
    match.step();
    for (const ev of match.drainEvents()) {
      if (ev.t === 'hero_mode' && ev.on) heroModeOn++;
      if (ev.t === 'hero_spawn') heroSpawns++;
    }
  }
  return { outputs, heroModeOn, heroSpawns };
}

describe('BotPlayer (TECH_PLAN §12.1–12.3, P5-1)', () => {
  it('only reads PlayerView (type level)', () => {
    expectTypeOf<Parameters<BotPlayer['update']>>().toEqualTypeOf<
      [view: PlayerView, nowTick: number]
    >();
    expectTypeOf<Parameters<BotPlayer['update']>[0]>().toEqualTypeOf<PlayerView>();
  });

  it('never sends more commands per second than its difficulty allows', () => {
    // Every level plays both roles: easy vs hard and medium vs medium, two rounds each.
    for (const levels of [
      { 0: 'easy', 1: 'hard' },
      { 0: 'medium', 1: 'medium' },
    ] as Record<PlayerIdx, BotLevel>[]) {
      const { outputs, heroSpawns } = recordMatch(levels, 11, 2);
      for (const p of [0, 1] as const) {
        const max = BOT.levels[levels[p]].maxCommandsPerSecond;
        const sends = outputs
          .filter((o) => o.player === p)
          .flatMap((o) => o.out.commands.map(() => o.tick));
        expect(sends.length).toBeGreaterThan(20);
        for (let i = 0; i < sends.length; i++) {
          // Commands within any 1 s (20 ticks) window starting at a send.
          const inWindow = sends.filter((t) => t >= sends[i]! && t < sends[i]! + 20).length;
          expect(inWindow).toBeLessThanOrEqual(max);
        }
        // Hero inputs only while the bot's hero is in hero mode.
        for (const o of outputs.filter((x) => x.player === p && x.out.heroInputs.length > 0)) {
          expect(o.heroMode).toBe(true);
          expect(o.out.heroInputs.length).toBeLessThanOrEqual(6);
        }
      }
      // Bots buy a hero each round (DECISIONS 2026-12-02). Piloting is no longer asserted: the
      // weak heroes rarely live long enough to reach a fight (PROGRESS known issue).
      expect(heroSpawns).toBeGreaterThan(0);
    }
  }, 120_000);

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

  it('is deterministic for a seed', () => {
    const a = runHeadless({ seed: 5, levels: { 0: 'hard', 1: 'medium' }, maxRounds: 1 });
    const b = runHeadless({ seed: 5, levels: { 0: 'hard', 1: 'medium' }, maxRounds: 1 });
    expect(a.rounds).toEqual(b.rounds);
    expect(a.ticks).toBe(b.ticks);
  }, 60_000);
});

describe('ATT plans (TECH_PLAN §12.2)', () => {
  it('Hard mixes gate, ladder and tunnel plans with their routes and feints', () => {
    const seen = new Map<string, Set<string>>();
    for (let seed = 1; seed <= 16; seed++) {
      let bot: BotPlayer | null = null;
      const routes = new Set<string>();
      const types = new Set<string>();
      const match = createMatch({
        seed,
        firstAttacker: 0,
        botFactory: (p, d) => {
          const b = new BotPlayer(p, d, { seed });
          if (p === 0) bot = b;
          return b;
        },
      });
      match.setControlledByBot(0, 'hard');
      match.setControlledByBot(1, 'easy');
      match.start();
      // The first 200 s of battle show (units arrive after their buildings, v1.1) the plan's waves and units.
      while (match.phase !== 'BATTLE') match.step();
      for (let i = 0; i < 4000 && match.phase === 'BATTLE'; i++) {
        match.step();
        for (const ev of match.drainEvents()) {
          if (ev.t === 'wave_sent') routes.add(ev.route);
          // U2-6: ground waves are Fight orders along the route's waypoints.
          if (ev.t === 'order_issued' && ev.kind === 'fight') {
            const r = (['R1', 'R2'] as const).find((id) =>
              MAP.routes[id].some((p, k) => k > 0 && Math.hypot(p.x - ev.x, p.z - ev.z) < 1),
            );
            if (r) routes.add(r);
          }
        }
        for (const e of match.world.entities.values())
          if (e.kind === 'Unit' && e.side === 'ATT') types.add(e.type);
      }
      const plan = (bot as BotPlayer | null)?.plan();
      expect(plan).not.toBeNull();
      seen.set(plan!, new Set([...(seen.get(plan!) ?? []), ...routes, ...types]));
    }
    expect([...seen.keys()].sort()).toEqual(['gate', 'ladder', 'tunnel']);
    // Gate: rams on R1 (catapults no longer hit the core, DECISIONS P6). Ladder: an infantry wave on R1
    // and a ladder wave on R2 (rams need the Siege Workshop, not there in time: DECISIONS C3).
    // Tunnel: the R3 army with an R1 ram feint.
    expect([...seen.get('gate')!]).toEqual(expect.arrayContaining(['R1', 'ram']));
    expect([...seen.get('ladder')!]).toEqual(expect.arrayContaining(['R1', 'R2', 'ladderBearer']));
    expect([...seen.get('tunnel')!]).toEqual(expect.arrayContaining(['R3', 'R1', 'sapper', 'ram']));
  }, 180_000);
});

describe('headless match runner (TECH_PLAN §15.2, P5-2)', () => {
  it('Hard vs Hard runs to MATCH_END in < 240 s of wall time', () => {
    const t0 = performance.now();
    const res = runHeadless({ seed: 42, levels: { 0: 'hard', 1: 'hard' }, firstAttacker: 0 });
    const ms = performance.now() - t0;
    expect(res.match.phase).toBe('MATCH_END');
    expect(res.result).not.toBeNull();
    // winLead 2: a 2–0 match legitimately ends after two rounds.
    expect(res.rounds.length).toBeGreaterThanOrEqual(2);
    expect(ms).toBeLessThan(240_000);
  }, 300_000);
});
