import {
  ABILITIES,
  BOT,
  GLOBAL,
  UNIT_STATS,
  type AttUnitType,
  type BotWavePreset,
  type Command,
  type CommandResult,
  type EntityId,
  type HeroClass,
  type PlayerView,
  type ViewEntity,
  UnitState,
  ViewFlag,
  type WaveTemplate,
} from '@siege/shared';
import { secondsToTicks, TICK_DT } from '../time';
import type { BotContext, Brain } from './context';
import { chooseHeroClass, enemyCore } from './heroBrain';
import {
  bestCluster,
  dist,
  enemyCombatants,
  enemyStructures,
  hasFlag,
  insideKeep,
  isRubble,
  isTower,
  outsideMoat,
} from './perception';

/** The core if reachable through rubble/open gates near `u`, else the next intact gate. */
function nearestGoal(v: PlayerView, u: ViewEntity): ViewEntity | null {
  const core = enemyCore(v);
  if (core && dist(core, u) <= 20) return core;
  for (const t of ['map_gate', 'map_inner_gate'] as const) {
    const g = v.entities.find(
      (e) => e.kind === 'Structure' && e.side === 'DEF' && e.type === t && !isRubble(e),
    );
    if (g) return g;
  }
  return core;
}

const presetCost = (p: BotWavePreset): number =>
  Object.entries(p.units).reduce(
    (g, [t, n]) => g + UNIT_STATS[t as AttUnitType].cost * (n ?? 0),
    0,
  );

const presetPop = (p: BotWavePreset): number =>
  Object.entries(p.units).reduce((g, [t, n]) => g + UNIT_STATS[t as AttUnitType].pop * (n ?? 0), 0);

const templateOf = (p: BotWavePreset): WaveTemplate => ({
  units: { ...p.units },
  route: p.route,
  target: 'core',
});

const sameTemplate = (a: WaveTemplate | null | undefined, b: WaveTemplate): boolean =>
  !!a && a.route === b.route && JSON.stringify(a.units) === JSON.stringify(b.units);

/**
 * Starting forces for ≈ `prepSpendFraction` of the budget (TECH_PLAN §12.2): the first preset's
 * units, taken round-robin until the next one no longer fits (or the wave is full).
 */
export function startingForces(
  preset: BotWavePreset,
  budget: number,
): Partial<Record<AttUnitType, number>> {
  const seq: AttUnitType[] = [];
  const pool = Object.entries(preset.units).map(([t, n]) => ({ t: t as AttUnitType, n: n ?? 0 }));
  const total = pool.reduce((s, p) => s + p.n, 0);
  for (let i = 0; i < total; i++) {
    // Sappers first (a tunnel wave needs them), then interleave by the remaining count.
    pool.sort(
      (a, b) =>
        Number(b.t === 'sapper' && b.n > 0) - Number(a.t === 'sapper' && a.n > 0) || b.n - a.n,
    );
    const p = pool.find((q) => q.n > 0)!;
    seq.push(p.t);
    p.n--;
  }
  const out: Partial<Record<AttUnitType, number>> = {};
  let spent = 0;
  let count = 0;
  for (let i = 0; count < GLOBAL.maxWaveSize; i++) {
    const t = seq[i % seq.length]!;
    const c = UNIT_STATS[t].cost;
    if (spent + c > budget) break;
    spent += c;
    count++;
    out[t] = (out[t] ?? 0) + 1;
  }
  return out;
}

/** Attacker logic (TECH_PLAN §12.2, §12.3). */
export class AttBrain implements Brain {
  private round = -1;
  private hero: HeroClass | null = null;
  private templatesDone = new Set<number>();
  private buyPlan: { type: AttUnitType; count: number }[] | null = null;
  private loadoutDone = false;
  private readySent = false;
  private battleStart = -1;
  private wavesSent = 0;
  private lastWaveTick = -1e9;
  private trollOrdered = new Set<number>();
  private lastFocus = -1e9;
  private lastIdleSend = -1e9;
  private launched = 0;
  private massWaves = 0;
  private feintSent = false;
  private lastGather = -1e9;
  private heroClassOverride: HeroClass | undefined;

  constructor(heroClass?: HeroClass) {
    this.heroClassOverride = heroClass;
  }

  private resetRound(ctx: BotContext): void {
    this.round = ctx.cur.round;
    this.hero = this.heroClassOverride ?? chooseHeroClass(ctx, 'ATT');
    this.templatesDone.clear();
    this.buyPlan = null;
    this.loadoutDone = false;
    this.readySent = false;
    this.battleStart = -1;
    this.wavesSent = 0;
    this.lastWaveTick = -1e9;
    this.trollOrdered.clear();
    this.lastFocus = -1e9;
    this.lastIdleSend = -1e9;
    this.launched = 0;
    this.massWaves = 0;
    this.feintSent = false;
    this.lastGather = -1e9;
  }

  /** Preset slots the bot may use (routes allowed by the difficulty). */
  private presets(ctx: BotContext): readonly BotWavePreset[] {
    return ctx.P.attPresets;
  }

  next(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.round !== this.round) this.resetRound(ctx);
    if (v.phase === 'PREP') return this.prep(ctx);
    if (v.phase === 'BATTLE' || v.phase === 'OVERTIME') return this.battle(ctx);
    return null;
  }

  onResult(cmd: Command, res: CommandResult): void {
    if (cmd.t !== 'sendWave' || !res.ok) return;
    // In mass mode the first wave (the staged PREP units on R3) is the digging wave.
    if (this.wavesSent === 0 && cmd.route === 'R3') this.massWaves = 1;
    this.wavesSent++;
  }

  // ------------------------------------------------------------ PREP

  private prep(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (this.hero && v.heroPicks.own !== this.hero) return { t: 'pickHero', heroClass: this.hero };
    if (!this.loadoutDone && ctx.P.abilities !== 'none') {
      this.loadoutDone = true;
      return { t: 'pickAbilities', a: ctx.P.loadout[0], b: ctx.P.loadout[1] };
    }
    const presets = this.presets(ctx);
    for (let i = 0; i < presets.length; i++) {
      if (this.templatesDone.has(i)) continue;
      this.templatesDone.add(i);
      const tpl = templateOf(presets[i]!);
      if (sameTemplate(v.templates[i], tpl)) continue;
      return { t: 'saveTemplate', slot: i, template: tpl };
    }
    if (!this.buyPlan) {
      const forces = startingForces(presets[0]!, v.gold * BOT.prepSpendFraction);
      this.buyPlan = Object.entries(forces).map(([type, count]) => ({
        type: type as AttUnitType,
        count: count ?? 0,
      }));
      // Diggers first: they are the slowest to reach the staging point.
      this.buyPlan.sort((a, b) => Number(b.type === 'sapper') - Number(a.type === 'sapper'));
    }
    const buy = this.buyPlan.shift();
    if (buy) return { t: 'buyUnits', unitType: buy.type, count: buy.count };
    if (this.readySent || v.ready[v.you]) return null;
    if (ctx.P.readyWhenDone || v.phaseTimeLeft <= BOT.readyBeforeEnd) {
      this.readySent = true;
      return { t: 'ready' };
    }
    return null;
  }

  // ------------------------------------------------------------ BATTLE

  private idleUnits(ctx: BotContext): ViewEntity[] {
    const v = ctx.cur;
    const inWave = new Set<number>();
    for (const w of v.waves) for (const id of w.unitIds) inWave.add(id);
    return v.entities.filter(
      (e) => e.side === 'ATT' && e.kind === 'Unit' && !inWave.has(e.id) && e.type !== 'troll',
    );
  }

  private battle(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (this.battleStart < 0) this.battleStart = ctx.tick;
    const ability = this.abilityCommand(ctx);
    if (ability) return ability;
    const troll = this.trollCommand(ctx);
    if (troll) return troll;
    const micro = ctx.P.micro ? this.microCommand(ctx) : null;
    if (micro) return micro;
    const presets = this.presets(ctx);
    if (ctx.P.mass && this.launched === 0 && this.wavesSent > 0) {
      const m = this.massCommand(ctx);
      if (m !== undefined) return m;
    }
    if (v.waveCooldown > 0) return null;
    if (this.wavesSent === 0) {
      if (ctx.tick - this.battleStart < secondsToTicks(BOT.firstWaveDelay)) return null;
      const idle = this.idleUnits(ctx).slice(0, GLOBAL.maxWaveSize);
      if (idle.length === 0) {
        this.wavesSent = 1;
        return null;
      }
      return {
        t: 'sendWave',
        unitIds: idle.map((u) => u.id),
        route: presets[0]!.route,
        target: 'core',
      };
    }
    const slot = this.choosePreset(ctx);
    const p = presets[slot]!;
    if (v.gold < presetCost(p)) return null;
    if (presetPop(p) > GLOBAL.maxAttackerPop) return null;
    this.lastWaveTick = ctx.tick;
    return { t: 'sendWave', templateSlot: slot, route: p.route, target: 'core' };
  }

  /**
   * Hard tunnel mass (TECH_PLAN §12.2 "combined"): units gather at a staging point before the
   * tunnel entrance and go in as R3 waves with one sapper each. A single digger keeps the dig
   * slow, and units entering before the tunnel opens catch up with the head, so every wave
   * emerges together beside the core. Returns undefined once done (normal wave logic).
   */
  private massCommand(ctx: BotContext): Command | null | undefined {
    const v = ctx.cur;
    const M = BOT.mass;
    const own = this.idleUnits(ctx);
    const staged = own.filter((u) => dist(u, M.staging) <= M.stagingRadius);
    const elapsed = (ctx.tick - this.battleStart) * TICK_DT;
    // Wave k of the mass (k = 1 after the staged digging wave).
    const k = this.massWaves;
    if (k > M.launchAt.length || elapsed > M.lastLaunch) {
      this.launched = 1;
      return undefined;
    }
    const sapper = staged.find((u) => u.type === 'sapper');
    if (
      sapper &&
      v.waveCooldown === 0 &&
      (staged.length >= M.waveUnits || elapsed >= M.launchAt[k - 1]!)
    ) {
      const others = staged.filter((u) => u.type !== 'sapper');
      const group = [sapper, ...others].slice(0, GLOBAL.maxWaveSize);
      this.massWaves++;
      return { t: 'sendWave', unitIds: group.map((u) => u.id), route: 'R3', target: 'core' };
    }
    // One cheap R2 ladder feint once the tunnel is being dug (template slot 3).
    const feint = this.presets(ctx)[M.feintSlot];
    if (!this.feintSent && k >= 1 && feint && v.waveCooldown === 0 && v.gold >= presetCost(feint)) {
      this.feintSent = true;
      return { t: 'sendWave', templateSlot: M.feintSlot, route: feint.route, target: 'core' };
    }
    // Gather: idle units elsewhere walk to the staging point.
    const loose = own.filter(
      (u) => dist(u, M.staging) > M.stagingRadius && u.state === UnitState.IDLE,
    );
    if (loose.length > 0 && ctx.tick - this.lastGather >= secondsToTicks(2)) {
      this.lastGather = ctx.tick;
      return {
        t: 'order',
        unitIds: loose.map((u) => u.id),
        kind: 'move',
        point: { x: M.staging.x, z: M.staging.z },
      };
    }
    // Buy the next wave: the type furthest below its share (a sapper first).
    const have: Partial<Record<AttUnitType, number>> = {};
    for (const u of own) have[u.type as AttUnitType] = (have[u.type as AttUnitType] ?? 0) + 1;
    let pick: AttUnitType | null = null;
    let worst = Infinity;
    for (const [t, n] of Object.entries(this.presets(ctx)[0]!.units) as [AttUnitType, number][]) {
      const share = (have[t] ?? 0) / n;
      if ((have[t] ?? 0) < n && share < worst) {
        worst = share;
        pick = t;
      }
    }
    if (!pick) return null;
    const cost = UNIT_STATS[pick].cost;
    const count = Math.min(M.buyBatch, Math.floor(v.gold / cost));
    return count >= 1 ? { t: 'buyUnits', unitType: pick, count } : null;
  }

  /** Wave composition (TECH_PLAN §12.2 "ATT wave composition"). */
  private choosePreset(ctx: BotContext): number {
    const n = this.presets(ctx).length;
    if (!ctx.P.adaptive) return n === 1 ? 0 : this.wavesSent % n;
    // Hard: after the tunnel mass, waves follow `BOT.hardPlan`. Adaptive: tunnel waves only
    // while they still arrive in time, a ballista → infantry instead of rams, many revealed
    // towers → a catapult push every third wave.
    const waveNo = this.wavesSent + 1;
    const plan = BOT.hardPlan;
    let slot: number = plan[Math.max(0, this.wavesSent - this.massWaves) % plan.length]!;
    const presets = this.presets(ctx);
    if (presets[slot]!.route === 'R3' && ctx.cur.phaseTimeLeft < BOT.tunnelMinTimeLeft) slot = 1;
    if (slot === 2) {
      const towers = enemyStructures(ctx.seen).filter((s) => isTower(s) && !isRubble(s));
      if (towers.length >= BOT.catapultTowerCount && waveNo % 3 === 0) slot = 4;
      else if (towers.some((t) => t.type === 'ballista')) slot = 1;
    }
    return slot;
  }

  private abilityCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const ab = v.abilities;
    if (!ab || ctx.P.abilities === 'none') return null;
    if (ab.loadout.includes('fireRain') && ab.readyIn.fireRain === 0) {
      const foes = enemyCombatants(ctx.seen);
      const c = bestCluster(foes, BOT.fireRainRadius);
      if (c && c.count >= ctx.P.fireRainMinEnemies && v.gold >= ABILITIES.fireRain.cost) {
        const timed =
          ctx.P.abilities !== 'both' ||
          v.entities.some(
            (e) => e.side === 'ATT' && e.kind === 'Unit' && dist(e, c.at) <= BOT.abilityWaveRadius,
          );
        if (timed)
          return { t: 'castAbility', ability: 'fireRain', point: { x: c.at.x, z: c.at.z } };
      }
    }
    if (
      ctx.P.abilities === 'both' &&
      ab.loadout.includes('summonTroll') &&
      ab.readyIn.summonTroll === 0 &&
      v.gold >= ABILITIES.summonTroll.cost &&
      ctx.tick - this.lastWaveTick <= secondsToTicks(BOT.trollAfterWave)
    ) {
      const last = v.waves[v.waves.length - 1];
      const ids = new Set(last?.unitIds ?? []);
      const u = v.entities.find((e) => ids.has(e.id) && outsideMoat(e) && e.layer === 0);
      if (u) return { t: 'castAbility', ability: 'summonTroll', point: { x: u.x, z: u.z } };
    }
    return null;
  }

  /**
   * Hard micro: own units near an enemy hero focus it; units left idle outside the deploy
   * zone (an attack-target order finished) go back at the next gate or the core.
   */
  private microCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const every = secondsToTicks(BOT.microEvery);
    const mine = v.entities.filter(
      (e) =>
        e.side === 'ATT' && e.kind === 'Unit' && e.layer === 0 && !hasFlag(e, ViewFlag.UNDERGROUND),
    );
    // Core assault (own units inside the keep): fight only defenders inside the keep (heroes
    // first, then the weakest), otherwise everyone hits the core — never chase out of it.
    const core = enemyCore(v);
    const inKeep = mine.filter((u) => insideKeep(u));
    if (core && inKeep.length >= BOT.microMinUnits) {
      if (ctx.tick - this.lastFocus < every) return null;
      this.lastFocus = ctx.tick;
      const visible = new Set(v.entities.map((e) => e.id));
      const foes = enemyCombatants(ctx.seen).filter(
        (e) => visible.has(e.id) && e.layer === 0 && insideKeep(e),
      );
      const score = (e: ViewEntity): number => (e.kind === 'Hero' ? -1e6 : 0) + e.hp;
      const target = foes.sort((a, b) => score(a) - score(b))[0] ?? core;
      const ids = inKeep
        .filter((u) => u.type !== 'ram' && u.type !== 'catapult')
        .sort((a, b) => dist(a, target) - dist(b, target))
        .slice(0, target === core ? GLOBAL.maxWaveSize : BOT.microMaxUnits)
        .map((u) => u.id);
      return { t: 'order', unitIds: ids, kind: 'attackTarget', targetId: target.id as EntityId };
    }
    // Focus fire: the weakest enemy fighter near a group of own units.
    const visibleNow = new Set(v.entities.map((e) => e.id));
    let best: { e: ViewEntity; near: ViewEntity[] } | null = null;
    const focusDue = ctx.tick - this.lastFocus >= every;
    for (const h of focusDue ? enemyCombatants(ctx.seen) : []) {
      if (!visibleNow.has(h.id) || h.layer !== 0) continue;
      const near = mine
        .filter((u) => dist(u, h) <= BOT.microRadius && u.type !== 'ram' && u.type !== 'catapult')
        .sort((a, b) => dist(a, h) - dist(b, h))
        .slice(0, BOT.microMaxUnits);
      if (near.length < BOT.microMinUnits) continue;
      // Heroes first (they do most of the killing), then the weakest fighter.
      const score = (e: ViewEntity): number => (e.kind === 'Hero' ? -1e6 : 0) + e.hp;
      if (!best || score(h) < score(best.e)) best = { e: h, near };
    }
    if (best) {
      this.lastFocus = ctx.tick;
      return {
        t: 'order',
        unitIds: best.near.map((u) => u.id),
        kind: 'attackTarget',
        targetId: best.e.id as EntityId,
      };
    }
    // Idle units at the tunnel staging point belong to the mass until it has launched.
    if (ctx.P.mass && this.launched === 0) return null;
    if (ctx.tick - this.lastIdleSend < every) return null;
    const idle = mine.filter((u) => u.state === UnitState.IDLE && u.x < BOT.idleSendBelowX);
    const inWave = new Set<number>();
    for (const w of v.waves) for (const id of w.unitIds) inWave.add(id);
    const loose = idle.filter((u) => !inWave.has(u.id)).slice(0, GLOBAL.maxWaveSize);
    if (loose.length === 0) return null;
    const goal = nearestGoal(v, loose[0]!);
    if (!goal) return null;
    this.lastIdleSend = ctx.tick;
    return {
      t: 'order',
      unitIds: loose.map((u) => u.id),
      kind: 'attackTarget',
      targetId: goal.id as EntityId,
    };
  }

  /** Summoned trolls join as idle units: send them at the next gate (or the core). */
  private trollCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const troll = v.entities.find(
      (e) => e.side === 'ATT' && e.type === 'troll' && !this.trollOrdered.has(e.id),
    );
    if (!troll) return null;
    this.trollOrdered.add(troll.id);
    const gate =
      v.entities.find(
        (e) => e.kind === 'Structure' && e.type === 'map_gate' && !isRubble(e) && e.side === 'DEF',
      ) ?? enemyCore(v);
    if (!gate) return null;
    return { t: 'order', unitIds: [troll.id], kind: 'attackTarget', targetId: gate.id as EntityId };
  }
}
