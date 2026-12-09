import {
  ABILITIES,
  BOT,
  BUILDINGS,
  GLOBAL,
  UNIT_STATS,
  UnitState,
  ViewFlag,
  type AttUnitType,
  type BotPlan,
  type BotPlanId,
  type BotWavePreset,
  type Command,
  type CommandResult,
  type EntityId,
  type FormationSpec,
  type HeroClass,
  type RouteId,
  type ViewEntity,
  type WaveTemplate,
  HERO,
} from '@siege/shared';
import { secondsToTicks, TICK_DT } from '../time';
import { ATT_ORDERS } from './buildOrders';
import { Builder } from './builder';
import type { BotContext, Brain } from './context';
import { available } from './tech';
import { chooseHeroClass, enemyCore } from './heroBrain';
import { MAP } from './perception';
import {
  bestCluster,
  dist,
  enemyCombatants,
  enemyStructures,
  hasFlag,
  insideKeep,
  insideOuterWall,
  isRubble,
  isTower,
  isWallLike,
  outsideMoat,
} from './perception';

type Units = Partial<Record<AttUnitType, number>>;
type Purpose = 'first' | 'army' | 'feint' | 'reinforce';

/** Tunnel length still to dig from the head (m): along the tunnel polyline to the exit. */
function remainingTunnel(head: { x: number; z: number }): number {
  const pts = MAP.tunnelPath;
  let after = 0;
  let out = 0;
  let best = Infinity;
  for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const k = Math.max(
      0,
      Math.min(1, ((head.x - a.x) * (b.x - a.x) + (head.z - a.z) * (b.z - a.z)) / (len * len)),
    );
    const d = Math.hypot(head.x - (a.x + k * (b.x - a.x)), head.z - (a.z + k * (b.z - a.z)));
    if (d < best) {
      best = d;
      out = after + (1 - k) * len;
    }
    after += len;
  }
  return out;
}

/** Route (R1/R2; R3 needs a sapper) whose polyline passes nearest to `p`. */
function nearestRoute(p: { x: number; z: number }): RouteId {
  let best: RouteId = 'R1';
  let bd = Infinity;
  for (const r of ['R1', 'R2'] as const) {
    const pts = MAP.routes[r];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const k = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / (len * len)),
      );
      const d = Math.hypot(p.x - (a.x + k * (b.x - a.x)), p.z - (a.z + k * (b.z - a.z)));
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
  }
  return best;
}

/** Breach target score: HP, distance, and a penalty for walls (gates are what rams hit). */
function breachScore(s: ViewEntity, cx: number, cz: number): number {
  const wall =
    s.type === 'map_inner_wall' || s.type === 'map_wall_weak' ? BOT.breachWallPenalty : 0;
  return s.hp + wall + BOT.breachDistWeight * dist(s, { x: cx, z: cz });
}

const unitsCost = (u: Units): number =>
  Object.entries(u).reduce((g, [t, n]) => g + UNIT_STATS[t as AttUnitType].cost * (n ?? 0), 0);

const templateOf = (p: BotWavePreset): WaveTemplate => ({
  units: { ...p.units },
  route: p.route,
  target: 'core',
});

const sameTemplate = (a: WaveTemplate | null | undefined, b: WaveTemplate): boolean =>
  !!a && a.route === b.route && JSON.stringify(a.units) === JSON.stringify(b.units);

/** Slow / key units first: they decide when a wave arrives. */
const BUY_ORDER: readonly AttUnitType[] = [
  'sapper',
  'ram',
  'ladderBearer',
  'catapult',
  'siegeTower',
  'shieldbearer',
  'archer',
  'sniper',
  'swordsman',
];
const isKey = (t: AttUnitType): boolean => BUY_ORDER.indexOf(t) <= BUY_ORDER.indexOf('siegeTower');

/**
 * Starting forces for ≈ `prepSpendFraction` of the budget (TECH_PLAN §12.2): the preset's
 * units, sappers / siege first, then round-robin by the remaining count, until the next one no
 * longer fits (or the wave is full). Without `fill` the preset is bought at most once.
 */
export function startingForces(preset: BotWavePreset, budget: number, fill = true): Units {
  const pool = Object.entries(preset.units).map(([t, n]) => ({ t: t as AttUnitType, n: n ?? 0 }));
  const seq: AttUnitType[] = [];
  const total = pool.reduce((s, p) => s + p.n, 0);
  for (let i = 0; i < total; i++) {
    pool.sort((a, b) => {
      const ka = a.n > 0 && isKey(a.t) ? 0 : 1;
      const kb = b.n > 0 && isKey(b.t) ? 0 : 1;
      return ka - kb || BUY_ORDER.indexOf(a.t) - BUY_ORDER.indexOf(b.t) || b.n - a.n;
    });
    const p = pool.find((q) => q.n > 0)!;
    seq.push(p.t);
    p.n--;
  }
  const out: Units = {};
  let spent = 0;
  for (let i = 0, count = 0; count < GLOBAL.maxWaveSize && seq.length > 0; i++) {
    if (!fill && i >= seq.length) break;
    const t = seq[i % seq.length]!;
    if (spent + UNIT_STATS[t].cost > budget) break;
    spent += UNIT_STATS[t].cost;
    count++;
    out[t] = (out[t] ?? 0) + 1;
  }
  return out;
}

/**
 * Attacker logic (TECH_PLAN §12.2, §12.3). Easy sends preset waves. Medium and Hard follow a
 * plan per round (`BOT.plans`): the first wave (PREP units) goes out at BATTLE + 2 s, the main
 * army gathers at a staging point and launches to arrive with it (siege and screen first, then
 * infantry, then archers), Hard adds a feint on another route; reinforcements follow. Micro:
 * archers and melee groups focus the enemy hero, catapults shoot revealed towers, units inside
 * the keep stay on the core.
 */
export class AttBrain implements Brain {
  private round = -1;
  private hero: HeroClass | null = null;
  private templatesDone = new Set<number>();
  private buyPlan: { type: AttUnitType; count: number; p: Purpose }[] | null = null;
  private loadoutDone = false;
  private readySent = false;
  private battleStart = -1;
  private wavesSent = 0;
  private lastWaveTick = -1e9;
  private trollOrdered = new Set<number>();
  private lastFocus = -1e9;
  private lastArcherFocus = -1e9;
  private lastCatapult = -1e9;
  private lastIdleSend = -1e9;
  /** Tick each unit was last launched on a route (idle units are not sent again at once). */
  private sentAt = new Map<number, number>();
  /** Follow-up orders of a launch (queued Fight legs), sent one per think. */
  private followUps: Command[] = [];
  private lastGather = -1e9;
  private lastGateOrder = -1e9;
  private orderedAt = new Map<number, number>();
  private catTarget = new Map<number, number>();
  private unitTarget = new Map<number, number>();
  // Plan state (per round).
  private planId: BotPlanId | null = null;
  private purpose = new Map<number, Purpose>();
  private pendingBuy: Purpose | null = null;
  private firstSent = false;
  private launched = false;
  private launchWaves = 0;
  private feintBought = false;
  private feintSent = false;
  private saving = false;
  private catapultBought = false;
  private headSample: { rem: number; tick: number; speed: number } | null = null;
  /** Plans used in attack rounds of this match and whether they won (adaptation). */
  private history: { plan: BotPlanId; won: boolean }[] = [];
  private scoreAtStart = 0;
  private heroClassOverride: HeroClass | undefined;
  private readonly builder = new Builder();
  private lastTick = 0;
  private lastRaidOrder = -1e9;

  constructor(heroClass?: HeroClass) {
    this.heroClassOverride = heroClass;
  }

  /** Plan of the current round (logs, tests). */
  currentPlan(): BotPlanId | null {
    return this.planId;
  }

  private plan(): BotPlan | null {
    return this.planId ? BOT.plans[this.planId] : null;
  }

  /** Rally point for the own hero (Hard objective), or null for the default objective. */
  rally(ctx: BotContext): { x: number; z: number } | null {
    // Tunnel plan: the hero waits at the main gate to draw the defence away from the exit.
    return this.plan()?.route === 'R3' && ctx.cur.side === 'ATT' ? BOT.lurePoint : null;
  }

  private choosePlan(ctx: BotContext): BotPlanId | null {
    const weights = Object.entries(ctx.P.plans) as [BotPlanId, number][];
    if (weights.length === 0) return null;
    // Adaptive (Hard): plans that already failed in this match are avoided while others remain.
    const failed = new Set(
      ctx.P.adaptive ? this.history.filter((h) => !h.won).map((h) => h.plan) : [],
    );
    let pool = weights.filter(([id]) => !failed.has(id));
    if (pool.length === 0) pool = weights;
    const total = pool.reduce((s, [, w]) => s + w, 0);
    let r = ctx.rng.next() * total;
    for (const [id, w] of pool) {
      r -= w;
      if (r < 0) return id;
    }
    return pool[pool.length - 1]![0];
  }

  private resetRound(ctx: BotContext): void {
    const v = ctx.cur;
    const last = this.history[this.history.length - 1];
    if (last && this.planId && v.score[v.you] > this.scoreAtStart) last.won = true;
    this.round = v.round;
    this.scoreAtStart = v.score[v.you];
    this.hero = this.heroClassOverride ?? chooseHeroClass(ctx, 'ATT');
    this.templatesDone.clear();
    this.buyPlan = null;
    this.loadoutDone = false;
    this.readySent = false;
    this.battleStart = -1;
    this.followUps = [];
    this.sentAt.clear();
    this.wavesSent = 0;
    this.lastWaveTick = -1e9;
    this.trollOrdered.clear();
    this.lastFocus = -1e9;
    this.lastArcherFocus = -1e9;
    this.lastCatapult = -1e9;
    this.lastIdleSend = -1e9;
    this.lastGather = -1e9;
    this.lastGateOrder = -1e9;
    this.lastRaidOrder = -1e9;
    this.orderedAt.clear();
    this.catTarget.clear();
    this.unitTarget.clear();
    this.purpose.clear();
    this.pendingBuy = null;
    this.firstSent = false;
    this.launched = false;
    this.launchWaves = 0;
    this.feintBought = false;
    this.feintSent = false;
    this.saving = false;
    this.catapultBought = false;
    this.headSample = null;
    this.planId = v.side === 'ATT' ? this.choosePlan(ctx) : null;
    if (this.planId) this.history.push({ plan: this.planId, won: false });
  }

  next(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.round !== this.round) this.resetRound(ctx);
    this.lastTick = ctx.tick;
    this.builder.sync(ctx, ATT_ORDERS[ctx.level][this.planId ?? 'preset'] ?? []);
    if (v.phase === 'PREP') return this.prep(ctx);
    if (v.phase === 'BATTLE' || v.phase === 'OVERTIME') return this.battle(ctx);
    return null;
  }

  onResult(cmd: Command, res: CommandResult): void {
    this.builder.onResult(cmd, res, this.lastTick);
    if (cmd.t === 'buyUnits') {
      if (res.ok && res.ids && this.pendingBuy) {
        for (const id of res.ids) this.purpose.set(id, this.pendingBuy);
      }
      this.pendingBuy = null;
    }
    if (cmd.t === 'sendWave' && res.ok) this.wavesSent++;
  }

  /** Recruits the chosen hero once the hero building stands and the gold is there. */
  private recruitHero(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (!this.hero || v.heroPicks.own !== null || v.gold < HERO.cost) return null;
    if (!v.tech.includes(HERO.altar['ATT'])) return null;
    return { t: 'pickHero', heroClass: this.hero };
  }

  // ------------------------------------------------------------ PREP

  private prep(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const recruit = this.recruitHero(ctx);
    if (recruit) return recruit;
    if (!this.loadoutDone && ctx.P.abilities !== 'none') {
      this.loadoutDone = true;
      const lo = ctx.P.abilities === 'both' && this.plan() ? this.plan()!.loadout : ctx.P.loadout;
      return { t: 'pickAbilities', a: lo[0], b: lo[1] };
    }
    const plan = this.plan();
    if (!plan) {
      const presets = ctx.P.attPresets;
      for (let i = 0; i < presets.length; i++) {
        if (this.templatesDone.has(i)) continue;
        this.templatesDone.add(i);
        const tpl = templateOf(presets[i]!);
        if (sameTemplate(v.templates[i], tpl)) continue;
        return { t: 'saveTemplate', slot: i, template: tpl };
      }
    }
    // Economy and tech buildings first (instant in PREP); units only with what is left.
    const place = this.builder.next(ctx);
    if (place) return place;
    const waiting = this.builder.prepPending(v.gold) > 0 && v.phaseTimeLeft > BOT.readyBeforeEnd;
    if (waiting) return null;
    if (!this.buyPlan) {
      // Starting forces: the first wave, then the army core with the rest of the budget. Types
      // whose building is not finished yet wait for the battle; a first wave that would lack
      // its siege units is not bought at all (the army gathers instead).
      const budget = Math.max(0, v.gold - this.builder.reserve(ctx)) * BOT.prepSpendFraction;
      const onlyOwn = (u: Units): Units =>
        Object.fromEntries(
          Object.entries(u).filter(([t]) => available(v, t as AttUnitType)),
        ) as Units;
      const complete = (u: Units): boolean =>
        Object.keys(u).every((t) => available(v, t as AttUnitType));
      const first: BotWavePreset = plan
        ? { units: complete(plan.first.units) ? plan.first.units : {}, route: plan.first.route }
        : { ...ctx.P.attPresets[0]!, units: onlyOwn(ctx.P.attPresets[0]!.units) };
      const forces = startingForces(first, budget, !plan);
      const toList = (u: Units, p: Purpose): { type: AttUnitType; count: number; p: Purpose }[] =>
        Object.entries(u)
          .map(([type, count]) => ({ type: type as AttUnitType, count: count ?? 0, p }))
          .sort((a, b) => BUY_ORDER.indexOf(a.type) - BUY_ORDER.indexOf(b.type));
      this.buyPlan = toList(forces, 'first');
      if (plan) {
        const core = startingForces(
          { units: onlyOwn(plan.prepArmy), route: plan.route },
          budget - unitsCost(forces),
        );
        this.buyPlan.push(...toList(core, 'army'));
      }
    }
    const buy = this.buyPlan.shift();
    if (buy) {
      this.pendingBuy = buy.p;
      return { t: 'buyUnits', unitType: buy.type, count: buy.count };
    }
    if (this.readySent || v.ready[v.you]) return null;
    // PREP income keeps flowing: spend it on another round of starting forces before readying.
    if (
      plan &&
      v.phaseTimeLeft > BOT.readyBeforeEnd + 5 &&
      v.gold - this.builder.reserve(ctx) >= BOT.prepTopUpGold
    ) {
      this.buyPlan = null;
      return null;
    }
    if (ctx.P.readyWhenDone || v.phaseTimeLeft <= BOT.readyBeforeEnd) {
      this.readySent = true;
      return { t: 'ready' };
    }
    return null;
  }

  // ------------------------------------------------------------ BATTLE

  /** Own ATT units not in a wave (trolls and underground units excluded). */
  private idleUnits(ctx: BotContext): ViewEntity[] {
    const v = ctx.cur;
    const inWave = new Set<number>();
    for (const w of v.waves) for (const id of w.unitIds) inWave.add(id);
    return v.entities.filter(
      (e) =>
        e.side === 'ATT' &&
        e.kind === 'Unit' &&
        !inWave.has(e.id) &&
        !e.ord &&
        e.type !== 'troll' &&
        !hasFlag(e, ViewFlag.UNDERGROUND),
    );
  }

  /** Population left under the attacker cap (own live units, units in the tunnel and the queue included). */
  private popRoom(ctx: BotContext): number {
    let pop = 0;
    for (const e of ctx.cur.entities) {
      if (e.side === 'ATT' && e.kind === 'Unit') pop += UNIT_STATS[e.type as AttUnitType].pop;
    }
    for (const q of ctx.cur.queue) pop += UNIT_STATS[q.unitType as AttUnitType].pop; // waiting units
    return GLOBAL.maxAttackerPop - pop;
  }

  private elapsed(ctx: BotContext): number {
    return (ctx.tick - this.battleStart) * TICK_DT;
  }

  private battle(ctx: BotContext): Command | null {
    if (this.battleStart < 0) this.battleStart = ctx.tick;
    return (
      this.followUps.shift() ??
      this.recruitHero(ctx) ??
      this.abilityCommand(ctx) ??
      this.trollCommand(ctx) ??
      (ctx.cur.phase !== 'OVERTIME' ? this.builder.next(ctx) : null) ??
      this.raidCommand(ctx) ??
      (ctx.P.micro ? this.microCommand(ctx) : null) ??
      (this.plan() ? this.planCommand(ctx) : this.presetCommand(ctx))
    );
  }

  /**
   * Launches `units` on `route` (UNIT_CONTROL v1.2 O7). Ground groups get Fight orders along
   * the route (the first replaces the queue, the rest are queued); the bot has no movement
   * code of its own. Only groups that need a wave mechanic (ladders, siege towers, the tunnel
   * with its sapper) still go as `sendWave`.
   */
  private send(ctx: BotContext, units: readonly ViewEntity[], route: RouteId): Command {
    this.lastWaveTick = ctx.tick;
    const group = units.slice(0, GLOBAL.maxWaveSize);
    const ids = group.map((u) => u.id as EntityId);
    const needsWave =
      route === 'R3' ||
      group.some(
        (u) => u.type === 'ladderBearer' || u.type === 'siegeTower' || u.type === 'sapper',
      );
    if (needsWave) return { t: 'sendWave', unitIds: ids, route, target: 'core' };
    this.wavesSent++;
    const legs = this.routeLegs(ctx, group, route);
    // F5/U3-3: the push to the gate (last leg of R1) walks as a 2-wide column.
    const centre = {
      x: group.reduce((a, u) => a + u.x, 0) / Math.max(1, group.length),
      z: group.reduce((a, u) => a + u.z, 0) / Math.max(1, group.length),
    };
    const gatePush = (i: number): FormationSpec | undefined =>
      route === 'R1' && i === legs.length - 1
        ? columnToward(i === 0 ? centre : legs[i - 1]!, legs[i]!)
        : undefined;
    this.followUps = legs.slice(1).map((p, k): Command => {
      const formation = gatePush(k + 1);
      return {
        t: 'order',
        unitIds: ids,
        kind: 'attackMove',
        point: p,
        queue: true,
        ...(formation ? { formation } : {}),
      };
    });
    // At the end of the route the whole group attacks what bars it: the gate (R1) or the weak
    // wall (R2). Once it has fallen the units idle and are sent on to the core.
    // Once the breach point has fallen the route ends at the core: attack it directly.
    const bar =
      this.breachTarget(ctx, route, legs[legs.length - 1]!) ??
      (legs.length === 1 && legs[0]!.x === MAP.core.center.x ? enemyCore(ctx.cur) : null);
    if (bar) {
      this.followUps.push({
        t: 'order',
        unitIds: ids,
        kind: 'attackTarget',
        targetId: bar.id as EntityId,
        queue: true,
      });
    }
    for (const id of ids) this.sentAt.set(id, ctx.tick);
    const first = gatePush(0);
    return {
      t: 'order',
      unitIds: ids,
      kind: 'attackMove',
      point: legs[0]!,
      ...(first ? { formation: first } : {}),
    };
  }

  /** The intact gate / weak wall nearest to the end of the route, null once it has fallen. */
  private breachTarget(
    ctx: BotContext,
    route: RouteId,
    end: { x: number; z: number },
  ): ViewEntity | null {
    const type = route === 'R2' ? 'map_wall_weak' : 'map_gate';
    let best: ViewEntity | null = null;
    for (const s of enemyStructures(ctx.cur)) {
      if (s.type !== type || isRubble(s)) continue;
      if (!best || dist(s, end) < dist(best, end)) best = s;
    }
    return best;
  }

  /**
   * Fight legs of a route from the group's position: the waypoints ahead of it, or the core
   * once the route's breach point (main gate on R1, weak wall on R2) has fallen.
   */
  private routeLegs(
    ctx: BotContext,
    group: readonly ViewEntity[],
    route: RouteId,
  ): { x: number; z: number }[] {
    const breachType = route === 'R2' ? 'map_wall_weak' : 'map_gate';
    const breached = enemyStructures(ctx.cur).some((s) => s.type === breachType && isRubble(s));
    if (breached) return [{ x: MAP.core.center.x, z: MAP.core.center.z }];
    const pts = MAP.routes[route];
    const cx = group.reduce((a, u) => a + u.x, 0) / Math.max(1, group.length);
    const cz = group.reduce((a, u) => a + u.z, 0) / Math.max(1, group.length);
    // The first waypoint that is still ahead: end of the segment nearest to the group.
    let start = 1;
    let bd = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const k = Math.max(
        0,
        Math.min(1, ((cx - a.x) * (b.x - a.x) + (cz - a.z) * (b.z - a.z)) / (len * len)),
      );
      const d = Math.hypot(cx - (a.x + k * (b.x - a.x)), cz - (a.z + k * (b.z - a.z)));
      if (d < bd) {
        bd = d;
        start = i;
      }
    }
    return pts.slice(start).map((p) => ({ x: p.x, z: p.z }));
  }

  /** Easy: the first wave at BATTLE + 2 s, then preset waves whenever affordable. */
  private presetCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.waveCooldown > 0) return null;
    const presets = ctx.P.attPresets;
    if (this.wavesSent === 0) {
      if (this.elapsed(ctx) < BOT.firstWaveDelay) return null;
      const idle = this.idleUnits(ctx);
      if (idle.length === 0) {
        this.wavesSent = 1;
        return null;
      }
      return this.send(ctx, idle, presets[0]!.route);
    }
    const slot = presets.length === 1 ? 0 : this.wavesSent % presets.length;
    const p = presets[slot]!;
    if (v.gold - this.builder.reserve(ctx) < unitsCost(p.units)) return null;
    this.lastWaveTick = ctx.tick;
    return { t: 'sendWave', templateSlot: slot, route: p.route, target: 'core' };
  }

  /** Buys the next short unit type of `want` (key units first); 'done' when complete. */
  private buyToward(
    ctx: BotContext,
    want: Units,
    have: readonly ViewEntity[],
    purpose: Purpose,
    batch: number,
    waitBlocked = false,
  ): Command | null | 'done' | 'wait' {
    const count: Partial<Record<string, number>> = {};
    for (const u of have) count[u.type] = (count[u.type] ?? 0) + 1;
    let pick: AttUnitType | null = null;
    let worst = Infinity;
    let blocked = false;
    for (const [t, n] of Object.entries(want) as [AttUnitType, number][]) {
      const c = count[t] ?? 0;
      if (c >= n) continue;
      // Locked by a building that is not finished: skipped (v1.1 §4), maybe waited for.
      if (!available(ctx.cur, t)) {
        blocked = true;
        continue;
      }
      const share = c / n - (isKey(t) ? 1 : 0);
      if (share < worst) {
        worst = share;
        pick = t;
      }
    }
    if (!pick) return blocked && waitBlocked ? 'wait' : 'done';
    const n = Math.min(
      batch,
      (want[pick] ?? 0) - (count[pick] ?? 0),
      Math.floor(Math.max(0, ctx.cur.gold - this.builder.reserve(ctx)) / UNIT_STATS[pick].cost),
      Math.floor(this.popRoom(ctx) / UNIT_STATS[pick].pop),
    );
    if (n < 1) return null;
    this.pendingBuy = purpose;
    return { t: 'buyUnits', unitType: pick, count: n };
  }

  private planCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const plan = this.plan()!;
    const t = this.elapsed(ctx);
    const idle = this.idleUnits(ctx);
    const of = (p: Purpose): ViewEntity[] =>
      idle.filter((u) => (this.purpose.get(u.id) ?? 'army') === p);

    // 1. First wave: the PREP units on the main route at BATTLE + 2 s.
    if (!this.firstSent) {
      if (t < BOT.firstWaveDelay || v.waveCooldown > 0) return null;
      this.firstSent = true;
      const first = of('first');
      // An R3 wave needs a sapper (its Lodge may not stand yet): the units join the army.
      if (
        first.length > 0 &&
        plan.first.route === 'R3' &&
        !first.some((u) => u.type === 'sapper')
      ) {
        for (const u of first) this.purpose.set(u.id, 'army');
      } else if (first.length > 0) return this.send(ctx, first, plan.first.route);
    }
    // 2. Feint (Hard): bought ahead, sent at its time on another route.
    if (ctx.P.feints && plan.feint && !this.feintSent) {
      const f = plan.feint;
      const mine = of('feint');
      this.saving = false;
      if (!this.feintBought) {
        if (t >= f.at - BOT.feintBuyLead) {
          const b = this.buyToward(ctx, f.units, mine, 'feint', 8, t < f.at + BOT.feintWaitTech);
          if (b === 'done') this.feintBought = true;
          else if (b === 'wait') this.saving = false;
          else if (b) return b;
          // Not affordable yet: the army waits so the feint goes out on time.
          else this.saving = true;
        }
      } else if (this.feintDue(ctx, t, f.at) && v.waveCooldown === 0 && mine.length > 0) {
        if (f.route !== 'R3' || mine.some((u) => u.type === 'sapper')) {
          this.feintSent = true;
          return this.send(ctx, mine, f.route);
        }
      }
    }
    // 3. Main army: gather at the staging point, launch with the first wave.
    if (!this.launched) return this.armyCommand(ctx, plan, of('army'), t);
    // 4. Reinforcements: leftover army units and reinforcement groups from the deploy zone.
    const reinf = of('reinforce')
      .concat(of('army'))
      .filter((u) => u.x >= BOT.idleSendBelowX);
    if (reinf.length >= BOT.reinforceMin && v.waveCooldown === 0)
      return this.send(ctx, reinf, plan.reinforceRoute);
    if (v.phaseTimeLeft > BOT.reinforceLastSeconds) {
      const want: Units = { ...plan.reinforce };
      // Adaptive (Hard): many revealed towers → a catapult joins the reinforcements.
      if (ctx.P.adaptive && plan.route !== 'R3') {
        const towers = enemyStructures(ctx.seen).filter((s) => isTower(s) && !isRubble(s));
        // A seen Forge (stone walls, ballistae) calls for catapults too (v1.1 §7, Hard tech).
        const forge = enemyStructures(ctx.seen).some((b) => b.type === 'forge' && !isRubble(b));
        if ((towers.length >= BOT.catapultTowerCount || forge) && !this.catapultBought)
          want.catapult = 1;
      }
      const b = this.buyToward(ctx, want, of('reinforce'), 'reinforce', 6);
      if (b && typeof b === 'object' && b.t === 'buyUnits' && b.unitType === 'catapult')
        this.catapultBought = true;
      if (b && typeof b === 'object') return b;
    }
    return null;
  }

  /**
   * Feint timing. Tunnel plan: the feint (a ram on R1) should hit the gate when the tunnel
   * opens, so it leaves once the observed dig head is `tunnelFeintLead` s from the exit; `at`
   * is the fallback. Other plans: at `at`.
   */
  private feintDue(ctx: BotContext, t: number, at: number): boolean {
    const tun = ctx.cur.tunnel;
    if (this.plan()?.route !== 'R3' || !tun || tun.open) return t >= at;
    const rem = remainingTunnel(tun.head);
    if (this.headSample && ctx.tick - this.headSample.tick >= secondsToTicks(2)) {
      const speed = (this.headSample.rem - rem) / ((ctx.tick - this.headSample.tick) * TICK_DT);
      this.headSample = { rem, tick: ctx.tick, speed };
    } else if (!this.headSample) this.headSample = { rem, tick: ctx.tick, speed: 0 };
    const sp = this.headSample.speed;
    if (sp > 0.1 && rem / sp <= BOT.tunnelFeintLead) return true;
    return t >= at;
  }

  private armyCommand(
    ctx: BotContext,
    plan: BotPlan,
    army: ViewEntity[],
    t: number,
  ): Command | null {
    const v = ctx.cur;
    const staged = army.filter((u) => dist(u, plan.staging) <= BOT.stagingRadius);
    const tunnel = plan.route === 'R3';
    const lastCall = tunnel ? BOT.mass.lastLaunch : plan.launchAt + BOT.mass.launchGrace;
    if (t > lastCall) {
      this.launched = true;
      return null;
    }
    const wanted = Object.values(plan.army).reduce((a, b) => a + (b ?? 0), 0);
    const complete = staged.length >= wanted * plan.launchFraction;
    const lead = plan.launchWithFirst ?? 0;
    const firstPast =
      lead > 0 &&
      v.entities.some((e) => this.purpose.get(e.id) === 'first' && e.x <= plan.staging.x - lead);
    const enough =
      tunnel || staged.length >= (this.launchWaves > 0 ? BOT.reinforceMin : BOT.launchMin);
    const go =
      (tunnel && this.launchWaves > 0) ||
      complete ||
      firstPast ||
      (t >= plan.launchAt && (enough || t >= plan.launchAt + BOT.mass.launchGrace)) ||
      (tunnel && staged.length >= BOT.mass.waveUnits);
    if (go && staged.length > 0 && v.waveCooldown === 0) {
      if (tunnel) {
        // Every R3 wave needs a sapper; one digger keeps the dig slow so the army catches up.
        const sapper = staged.find((u) => u.type === 'sapper');
        if (sapper) {
          this.launchWaves++;
          if (this.launchWaves >= BOT.mass.waves) this.launched = true;
          const rest = staged.filter((u) => u.type !== 'sapper');
          return this.send(ctx, [sapper, ...rest], 'R3');
        }
      } else {
        // Siege and screen first, then infantry, then archers.
        const rank: Partial<Record<string, number>> = {
          ram: 0,
          catapult: 0,
          ladderBearer: 0,
          shieldbearer: 1,
          swordsman: 2,
          archer: 3,
        };
        // Ladder bearers go as their own ladder wave: a wave with bearers waits for its ladders,
        // the main wave breaks the weak wall meanwhile.
        const bearers = staged.filter((u) => u.type === 'ladderBearer');
        const group =
          bearers.length > 0 && bearers.length < staged.length
            ? bearers
            : staged
                .filter((u) => u.type !== 'ladderBearer' || bearers.length === staged.length)
                .sort((a, b) => (rank[a.type] ?? 2) - (rank[b.type] ?? 2));
        this.launchWaves++;
        return this.send(ctx, group, plan.route);
      }
    }
    if (go && staged.length > 0) return null;
    return this.gather(ctx, plan, army) ?? this.buyArmy(ctx, plan, army);
  }

  private gather(ctx: BotContext, plan: BotPlan, army: ViewEntity[]): Command | null {
    const loose = army.filter(
      (u) => dist(u, plan.staging) > BOT.stagingRadius && u.state === UnitState.IDLE,
    );
    if (loose.length === 0 || ctx.tick - this.lastGather < secondsToTicks(2)) return null;
    this.lastGather = ctx.tick;
    return {
      t: 'order',
      unitIds: loose.map((u) => u.id),
      kind: 'move',
      point: { x: plan.staging.x, z: plan.staging.z },
    };
  }

  /** Buys the army; adaptive: a catapult once towers are revealed, more infantry vs a ballista. */
  private buyArmy(ctx: BotContext, plan: BotPlan, army: ViewEntity[]): Command | null {
    // Units bought later would not reach the staging point in time; a feint is being saved for.
    if (this.saving || this.elapsed(ctx) > plan.launchAt - plan.buyUntilBeforeLaunch) return null;
    const want: Units = { ...plan.army };
    if (ctx.P.adaptive && plan.route !== 'R3') {
      const towers = enemyStructures(ctx.seen).filter((s) => isTower(s) && !isRubble(s));
      if (towers.some((s) => s.type === 'ballista'))
        want.swordsman = (want.swordsman ?? 0) + BOT.ballistaExtraInfantry;
    }
    const b = this.buyToward(ctx, want, army, 'army', 4);
    if (b !== 'done') return b === 'wait' ? null : b;
    // Complete: more infantry while staging (two full waves at most).
    if (army.length >= 2 * GLOBAL.maxWaveSize - 4) return null;
    const spare = Math.max(0, ctx.cur.gold - this.builder.reserve(ctx));
    const n = Math.min(
      4,
      Math.floor(spare / UNIT_STATS.swordsman.cost),
      Math.floor(this.popRoom(ctx) / UNIT_STATS.swordsman.pop),
    );
    if (n < 1) return null;
    this.pendingBuy = 'army';
    return { t: 'buyUnits', unitType: 'swordsman', count: n };
  }

  /**
   * DEF units at the camp (v1.1 §7): enemy fighters within `raid.radius` of an own camp building.
   * Own buildings give vision, so the current view is used (no reaction delay for an alarm).
   */
  private raiders(ctx: BotContext): ViewEntity[] {
    const v = ctx.cur;
    const camp = v.entities.filter(
      (e) => e.side === v.side && e.kind === 'Structure' && e.type in BUILDINGS && e.hp > 0,
    );
    if (camp.length === 0) return [];
    return enemyCombatants(v).filter((f) => camp.some((b) => dist(b, f) <= BOT.raid.radius));
  }

  /** Hard: the hero goes for the raiders too (null when nothing is at the camp). */
  heroGoal(ctx: BotContext): { x: number; z: number } | null {
    if (ctx.P.raidResponse !== 'units+hero' || ctx.cur.phase === 'PREP') return null;
    const r = this.raiders(ctx)[0];
    return r ? { x: r.x, z: r.z } : null;
  }

  /** Medium / Hard: idle units near the raiders go back to the camp and attack them. */
  private raidCommand(ctx: BotContext): Command | null {
    if (
      ctx.P.raidResponse === 'none' ||
      ctx.tick - this.lastRaidOrder < secondsToTicks(BOT.raid.every)
    )
      return null;
    const foes = this.raiders(ctx);
    if (foes.length === 0) return null;
    const at = foes[0]!;
    const units = this.idleUnits(ctx).filter(
      (u) => u.layer === 0 && dist(u, at) <= BOT.raid.pullRadius && dist(u, at) > 8,
    );
    if (units.length === 0) return null;
    this.lastRaidOrder = ctx.tick;
    return {
      t: 'order',
      unitIds: units.slice(0, GLOBAL.maxWaveSize).map((u) => u.id),
      kind: 'attackMove',
      point: { x: at.x, z: at.z },
    };
  }

  private abilityCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const ab = v.abilities;
    if (!ab || ctx.P.abilities === 'none') return null;
    if (ab.loadout.includes('fireRain') && ab.readyIn.fireRain === 0 && available(v, 'fireRain')) {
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
    // Freeze Wall (Hard): the gate / wall segment the attack is breaking.
    if (
      ctx.P.abilities === 'both' &&
      ab.loadout.includes('freezeWall') &&
      available(v, 'freezeWall') &&
      ab.readyIn.freezeWall === 0 &&
      v.gold >= ABILITIES.freezeWall.cost
    ) {
      const mine = v.entities.filter((e) => e.side === 'ATT' && e.kind === 'Unit');
      for (const s of enemyStructures(v)) {
        if (!isWallLike(s) || isRubble(s) || s.hp < s.maxHp * BOT.freezeMinHp) continue;
        const near = mine.filter((u) => dist(u, s) <= 6);
        if (near.length >= BOT.freezeMinUnits || near.some((u) => u.type === 'ram')) {
          return {
            t: 'castAbility',
            ability: 'freezeWall',
            point: { x: s.x, z: s.z },
            structureId: s.id as EntityId,
          };
        }
      }
    }
    if (
      ctx.P.abilities === 'both' &&
      (!this.plan() || this.launched) &&
      ab.loadout.includes('summonTroll') &&
      available(v, 'summonTroll') &&
      ab.readyIn.summonTroll === 0 &&
      v.gold >= ABILITIES.summonTroll.cost + BOT.trollSpareGold &&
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
   * Micro: inside the keep units fight only defenders inside it, else the core; archers and
   * melee groups focus the enemy hero (then the weakest fighter); catapults shoot revealed
   * towers; idle units outside the deploy zone go at the next gate once the army launched.
   */
  private microCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const every = secondsToTicks(BOT.microEvery);
    const mine = v.entities.filter(
      (e) =>
        e.side === 'ATT' && e.kind === 'Unit' && e.layer === 0 && !hasFlag(e, ViewFlag.UNDERGROUND),
    );
    const visible = new Set(v.entities.map((e) => e.id));
    const foes = enemyCombatants(ctx.seen).filter((e) => visible.has(e.id) && e.layer === 0);
    const score = (e: ViewEntity): number => (e.kind === 'Hero' ? -1e6 : 0) + e.hp;
    const order = (units: readonly ViewEntity[], target: ViewEntity): Command => {
      for (const u of units) {
        this.orderedAt.set(u.id, ctx.tick);
        this.unitTarget.set(u.id, target.id);
      }
      return {
        t: 'order',
        unitIds: units.map((u) => u.id),
        kind: 'attackTarget',
        targetId: target.id as EntityId,
      };
    };
    const plan = this.plan();
    // Units gathering at the staging point are not touched before the launch; a unit gets at
    // most one micro order per `microEvery` (rules must not fight over it).
    const free = (u: ViewEntity): boolean =>
      (!plan || this.launched || dist(u, plan.staging) > BOT.stagingRadius * 2) &&
      ctx.tick - (this.orderedAt.get(u.id) ?? -1e9) >= every;

    // Core assault inside the keep: defenders inside it (heroes first), else the core.
    const core = enemyCore(v);
    const inKeep = mine.filter((u) => insideKeep(u));
    const assault = !!core && inKeep.length >= BOT.microMinUnits;
    if (core && assault && ctx.tick - this.lastFocus >= every) {
      this.lastFocus = ctx.tick;
      const target = foes.filter((e) => insideKeep(e)).sort((a, b) => score(a) - score(b))[0];
      const units = inKeep
        .filter((u) => u.type !== 'ram' && u.type !== 'catapult')
        .sort((a, b) => dist(a, target ?? core) - dist(b, target ?? core))
        .slice(0, target ? BOT.microMaxUnits : GLOBAL.maxWaveSize);
      return order(units, target ?? core);
    }
    // Archers focus the enemy hero.
    const hero = foes.find((e) => e.kind === 'Hero');
    if (hero && ctx.tick - this.lastArcherFocus >= every) {
      const archers = mine.filter(
        (u) =>
          u.type === 'archer' &&
          dist(u, hero) <= BOT.archerFocusRange &&
          insideKeep(u) === insideKeep(hero) &&
          free(u),
      );
      if (archers.length >= 2) {
        this.lastArcherFocus = ctx.tick;
        return order(archers, hero);
      }
    }
    // Catapults: a revealed tower that covers them first, else the nearest intact gate (the
    // inner gate opens the keep for the infantry), else their own target choice. Catapults
    // never attack the core (DECISIONS P6).
    if (ctx.tick - this.lastCatapult >= every) {
      const towers = enemyStructures(ctx.seen).filter((s) => isTower(s) && !isRubble(s));
      const lockFree = (u: ViewEntity): boolean =>
        ctx.tick - (this.orderedAt.get(u.id) ?? -1e9) >= every;
      for (const c of mine.filter((u) => u.type === 'catapult' && lockFree(u))) {
        const tw = towers
          .filter((s) => dist(s, c) <= BOT.catapultTowerRange)
          .sort((a, b) => dist(a, c) - dist(b, c))[0];
        const gate = enemyStructures(ctx.seen)
          .filter(
            (s) =>
              (s.type === 'map_gate' || s.type === 'map_inner_gate' || s.type === 'gate') &&
              !isRubble(s) &&
              dist(s, c) <= BOT.catapultGateRange,
          )
          .sort((a, b) => dist(a, c) - dist(b, c))[0];
        const target = tw ?? gate ?? null;
        // Already on it: no new order.
        if (target && this.catTarget.get(c.id) !== target.id) {
          this.catTarget.set(c.id, target.id);
          this.lastCatapult = ctx.tick;
          return order([c], target);
        }
      }
    }
    // Breach assault: melee units outside the outer wall near the intact main gate, or inside
    // the outer wall near the keep, attack the nearest gate / keep wall together (every hit
    // pauses a repair).
    if (!assault && ctx.tick - this.lastGateOrder >= every) {
      const melee = mine.filter(
        (u) => free(u) && (u.type === 'swordsman' || u.type === 'shieldbearer' || u.type === 'ram'),
      );
      const outside = melee.filter((u) => !insideOuterWall(u));
      const court = melee.filter((u) => insideOuterWall(u) && !insideKeep(u));
      // Rams only break gates (walls take ×0.4 from them).
      for (const [group, types] of [
        [outside.filter((u) => u.type === 'ram'), ['map_gate']],
        [outside.filter((u) => u.type !== 'ram'), ['map_gate', 'map_wall_weak']],
        [court.filter((u) => u.type === 'ram'), ['map_inner_gate']],
        // Infantry in the court breaks the keep (Fight orders do not go through walls).
        [court.filter((u) => u.type !== 'ram'), ['map_inner_gate', 'map_inner_wall']],
      ] as const) {
        if (group.length === 0) continue;
        const min = group[0]!.type === 'ram' ? 1 : BOT.microMinUnits;
        if (group.length < min) continue;
        const candidates = enemyStructures(v).filter(
          (s) => (types as readonly string[]).includes(s.type) && !isRubble(s),
        );
        const range =
          group[0]!.type === 'ram' || insideOuterWall(group[0]!)
            ? BOT.courtAssaultRange
            : BOT.gateAssaultRange;
        // Units already ordered at a target are left alone for a while.
        const fresh = (u: ViewEntity, t: ViewEntity): boolean =>
          !(
            this.unitTarget.get(u.id) === t.id &&
            ctx.tick - (this.orderedAt.get(u.id) ?? -1e9) < secondsToTicks(BOT.orderMemory)
          );
        // The structure with the most own units in reach (gates preferred, then lower score).
        let target: ViewEntity | null = null;
        let near: ViewEntity[] = [];
        let bestScore = Infinity;
        for (const c of candidates) {
          const inReach = group.filter((u) => dist(u, c) <= range);
          if (inReach.length < min) continue;
          const cx = inReach.reduce((a, u) => a + u.x, 0) / inReach.length;
          const cz = inReach.reduce((a, u) => a + u.z, 0) / inReach.length;
          const score = breachScore(c, cx, cz) - inReach.length * BOT.breachUnitWeight;
          if (score < bestScore) {
            bestScore = score;
            target = c;
            near = inReach.filter((u) => fresh(u, c));
          }
        }
        if (!target) continue;
        if (near.length >= min) {
          this.lastGateOrder = ctx.tick;
          return order(near.slice(0, GLOBAL.maxWaveSize), target);
        }
      }
    }
    // Melee focus: the enemy hero, then the weakest fighter, near a group of own units.
    if (!assault && ctx.tick - this.lastFocus >= every) {
      let best: { e: ViewEntity; near: ViewEntity[] } | null = null;
      for (const h of foes) {
        // Never chase into (or out of) the keep: its walls are in the way.
        const near = mine
          .filter(
            (u) =>
              insideKeep(u) === insideKeep(h) &&
              dist(u, h) <= BOT.microRadius &&
              free(u) &&
              (u.type === 'swordsman' || u.type === 'shieldbearer' || u.type === 'sapper'),
          )
          .sort((a, b) => dist(a, h) - dist(b, h))
          .slice(0, BOT.microMaxUnits);
        if (near.length < BOT.microMinUnits) continue;
        if (!best || score(h) < score(best.e)) best = { e: h, near };
      }
      if (best) {
        this.lastFocus = ctx.tick;
        return order(best.near, best.e);
      }
    }
    // Idle units outside the deploy zone (an order finished) go at the next gate.
    if (ctx.tick - this.lastIdleSend < every) return null;
    const loose = this.idleUnits(ctx)
      .filter((u) => u.state === UnitState.IDLE && u.x < BOT.idleSendBelowX && free(u))
      .filter((u) => !plan || this.launched || this.purpose.get(u.id) !== 'army')
      .slice(0, GLOBAL.maxWaveSize);
    if (loose.length === 0) return null;
    this.lastIdleSend = ctx.tick;
    // As a wave on the nearest route: it joins there and follows FF_ATT_CORE, which leads
    // through the cheapest wall or gate (attack orders on far structures steer straight).
    if (v.waveCooldown > 0) return null;
    const first = loose[0]!;
    const route = nearestRoute(first);
    const goal = this.routeLegs(ctx, [first], route).pop()!;
    // Units already standing at the end of their route wait for the breach micro.
    const near = loose.filter(
      (u) =>
        dist(u, first) <= BOT.stagingRadius * 2 &&
        dist(u, goal) > BOT.idleSendArrived &&
        ctx.tick - (this.sentAt.get(u.id) ?? -1e9) >= secondsToTicks(BOT.resendAfter),
    );
    if (near.length === 0) return null;
    return this.send(ctx, near, route);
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

/** U3-3: a column formation at `to`, heading from `from` (the drag direction is the heading). */
export function columnToward(
  from: { x: number; z: number },
  to: { x: number; z: number },
): FormationSpec {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const l = Math.hypot(dx, dz) || 1;
  // The front of a line is the left of its drag direction: drag across the heading.
  const ux = -dz / l;
  const uz = dx / l;
  return {
    p0: { x: to.x - ux, z: to.z - uz },
    p1: { x: to.x + ux, z: to.z + uz },
    preset: 'column',
  };
}
