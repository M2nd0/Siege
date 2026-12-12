import {
  BOT,
  ECONOMY,
  GLOBAL,
  STRUCTURE_STATS,
  UNIT_STATS,
  ViewFlag,
  type Command,
  type CommandResult,
  type DefGuardType,
  type EntityId,
  type HeroClass,
  type RouteId,
  type ViewEntity,
  HERO,
} from '@siege/shared';
import { secondsToTicks } from '../time';
import { DEF_ORDERS } from './buildOrders';
import { Builder, layoutRects } from './builder';
import type { BotContext, Brain } from './context';
import { available } from './tech';
import { chooseHeroClass } from './heroBrain';
import {
  LAYOUTS,
  ROUTE_DEFENSE_POINT,
  ROUTE_TOWERS,
  ROUTE_TRAPS,
  type LayoutItem,
} from './layouts';
import {
  MAP,
  dist,
  enemyCombatants,
  enemyStructures,
  hasFlag,
  insideOuterWall,
  isGuard,
  isRubble,
  isWallLike,
  ownStructures,
  ownUnits,
} from './perception';

const MAP_SEGMENTS: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_gate',
  'map_inner_wall',
  'map_inner_gate',
]);

/** Every layout cell of every level: economy buildings keep clear of them. */
const RESERVED = layoutRects([
  ...Object.values(LAYOUTS).flat(),
  ...Object.values(ROUTE_TOWERS).flat(),
  ...Object.values(ROUTE_TRAPS).flat(),
]);

const placeCmd = (i: LayoutItem): Command => ({
  t: 'place',
  structureType: i.type,
  cell: { x: i.cell.x, z: i.cell.z },
  rot: i.rot,
});

/** Defender logic (TECH_PLAN §12.2, §12.3). */
export class DefBrain implements Brain {
  private round = -1;
  private hero: HeroClass | null = null;
  private layoutIdx = 0;
  private guardsBought = new Set<string>();
  private readySent = false;
  /** Routes of waves seen, newest last (banner / tunnel / units inside). */
  private routes: RouteId[] = [];
  private bannerWaves = new Set<number>();
  private placed = new Set<string>();
  private lastRepair = new Map<number, number>();
  private lastRebuild = new Map<number, number>();
  private coreHp = -1;
  private coreHitTick = -1e9;
  private lastGuardOrder = -1e9;
  private guardPoint: { x: number; z: number } | null = null;
  private nextGuardType = 0;
  private heroClassOverride: HeroClass | undefined;
  private readonly builder = new Builder();
  private lastTick = 0;
  private raid: { at: { x: number; z: number }; until: number } | null = null;
  private raidsDone = 0;
  private lastRaidCheck = -1e9;
  private battleStart = -1;

  constructor(heroClass?: HeroClass) {
    this.heroClassOverride = heroClass;
  }

  private resetRound(ctx: BotContext): void {
    this.round = ctx.cur.round;
    this.hero = this.heroClassOverride ?? chooseHeroClass(ctx, 'DEF');
    this.layoutIdx = 0;
    this.guardsBought.clear();
    this.readySent = false;
    this.routes = [];
    this.bannerWaves.clear();
    this.placed.clear();
    this.lastRepair.clear();
    this.lastRebuild.clear();
    this.coreHp = -1;
    this.coreHitTick = -1e9;
    this.lastGuardOrder = -1e9;
    this.guardPoint = null;
    this.raid = null;
    this.raidsDone = 0;
    this.lastRaidCheck = -1e9;
    this.battleStart = -1;
  }

  next(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.round !== this.round) this.resetRound(ctx);
    this.lastTick = ctx.tick;
    this.builder.sync(ctx, DEF_ORDERS[ctx.level], RESERVED);
    if (v.phase === 'PREP') return this.prep(ctx);
    if (v.phase === 'BATTLE' || v.phase === 'OVERTIME') return this.battle(ctx);
    return null;
  }

  onResult(cmd: Command, res: CommandResult): void {
    this.builder.onResult(cmd, res, this.lastTick);
    if (cmd.t === 'place') {
      // Done or impossible: either way, do not try this item again this round.
      this.placed.add(`${cmd.structureType}@${cmd.cell.x},${cmd.cell.z}`);
    }
    if (!res.ok && cmd.t === 'order') this.guardPoint = null;
  }

  /** Recruits the chosen hero once the hero building stands and the gold is there. */
  private recruitHero(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (!this.hero || v.heroPicks.own !== null || v.gold < HERO.cost) return null;
    if (!v.tech.includes(HERO.altar['DEF'])) return null;
    return { t: 'pickHero', heroClass: this.hero };
  }

  // ------------------------------------------------------------ PREP

  private prep(ctx: BotContext): Command | null {
    const v = ctx.cur;
    const recruit = this.recruitHero(ctx);
    if (recruit) return recruit;
    const layout = LAYOUTS[ctx.P.layout];
    // Economy and tech buildings first (instant in PREP; they cost 3x since the economy rebalance
    // and the layout would otherwise eat all the gold), then the layout, then wait until paid.
    const build = this.builder.next(ctx);
    if (build) return build;
    // Items whose building is not finished yet (Forge, ...) are placed later (`catchUp`).
    while (this.layoutIdx < layout.length) {
      const item = layout[this.layoutIdx++]!;
      if (!available(v, item.type) || v.gold < STRUCTURE_STATS[item.type].cost) continue;
      return placeCmd(item);
    }
    if (this.builder.prepPending(v.gold) > 0 && v.phaseTimeLeft > BOT.readyBeforeEnd) return null;
    for (const [type, want] of Object.entries(ctx.P.guards)) {
      if (this.guardsBought.has(type)) continue;
      if (!available(v, type as DefGuardType) && type !== 'footman') continue;
      this.guardsBought.add(type);
      const cost = UNIT_STATS[type as DefGuardType].cost;
      const spare = v.gold - ctx.P.repairReserve - this.builder.reserve(ctx);
      const n = Math.min(want ?? 0, Math.floor(spare / cost));
      if (n >= 1)
        return { t: 'buyGuard', guardType: type as DefGuardType, count: n, spawn: 'core' };
    }
    if (this.readySent || v.ready[v.you]) return null;
    if (ctx.P.readyWhenDone || v.phaseTimeLeft <= BOT.readyBeforeEnd) {
      this.readySent = true;
      return { t: 'ready' };
    }
    return null;
  }

  // ------------------------------------------------------------ BATTLE

  private observe(ctx: BotContext): void {
    const s = ctx.seen;
    for (const b of s.banners) {
      if (this.bannerWaves.has(b.waveId)) continue;
      this.bannerWaves.add(b.waveId);
      this.routes.push(b.route);
    }
    if (s.tunnel && !this.routes.includes('R3')) this.routes.push('R3');
    const core = ownStructures(s).find((e) => e.type === 'core');
    if (core) {
      if (this.coreHp >= 0 && core.hp < this.coreHp) this.coreHitTick = s.tick;
      this.coreHp = core.hp;
    }
  }

  private battle(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (this.battleStart < 0) this.battleStart = ctx.tick;
    this.observe(ctx);
    return (
      this.recruitHero(ctx) ??
      this.repairCommand(ctx) ??
      this.rebuildCommand(ctx) ??
      this.guardOrder(ctx) ??
      (v.phase === 'BATTLE' ? this.builder.next(ctx) : null) ??
      this.catchUp(ctx) ??
      this.reactionBuild(ctx) ??
      this.buyGuards(ctx)
    );
  }

  private repairCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.gold <= 0) return null;
    const recently = (id: number): boolean =>
      ctx.tick - (this.lastRepair.get(id) ?? -1e9) < secondsToTicks(5);
    const mark = (id: number): Command => {
      this.lastRepair.set(id, ctx.tick);
      return { t: 'repair', id: id as EntityId };
    };
    const quiet = ctx.P.coreRepairQuiet;
    if (quiet !== null) {
      const core = ownStructures(v).find((e) => e.type === 'core');
      if (
        core &&
        core.hp < core.maxHp &&
        !hasFlag(core, ViewFlag.REPAIRING) &&
        !recently(core.id) &&
        ctx.tick - this.coreHitTick >= secondsToTicks(quiet)
      )
        return mark(core.id);
    }
    const below = ctx.P.wallRepairBelow;
    if (below === null) return null;
    let worst: ViewEntity | null = null;
    for (const s of ownStructures(ctx.seen)) {
      if (!isWallLike(s) || isRubble(s) || hasFlag(s, ViewFlag.REPAIRING) || recently(s.id))
        continue;
      const f = s.hp / s.maxHp;
      if (f < below && (!worst || f < worst.hp / worst.maxHp)) worst = s;
    }
    return worst ? mark(worst.id) : null;
  }

  private rebuildCommand(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (!ctx.P.adaptRoutes || v.phase !== 'BATTLE') return null;
    const foes = enemyCombatants(ctx.seen);
    for (const s of ownStructures(v)) {
      if (!isRubble(s) || !MAP_SEGMENTS.has(s.type)) continue;
      if (ctx.tick - (this.lastRebuild.get(s.id) ?? -1e9) < secondsToTicks(10)) continue;
      const cost =
        s.type === 'map_gate' || s.type === 'map_inner_gate'
          ? ECONOMY.barricade.cost
          : ECONOMY.rebuildWall.cost;
      if (v.gold < cost) continue;
      if (foes.some((e) => dist(e, s) <= BOT.rebuildClearRadius)) continue;
      this.lastRebuild.set(s.id, ctx.tick);
      return { t: 'rebuild', id: s.id as EntityId };
    }
    return null;
  }

  /** Where guards should fight: tunnel exit, attackers inside, or the last wave's route. */
  private threatPoint(ctx: BotContext): { x: number; z: number } | null {
    const s = ctx.seen;
    // A detected tunnel (the view holds it only once detected) puts the guards at the R3 route end.
    if (s.tunnel) return ROUTE_DEFENSE_POINT.R3;
    const inside = enemyCombatants(s)
      .filter((e) => insideOuterWall(e) && e.layer === 0)
      .sort((a, b) => dist(a, MAP.core.center) - dist(b, MAP.core.center))[0];
    if (inside) return { x: inside.x, z: inside.z };
    const last = this.routes[this.routes.length - 1];
    return last ? ROUTE_DEFENSE_POINT[last] : null;
  }

  private guardOrder(ctx: BotContext): Command | null {
    if (ctx.level === 'easy') return null;
    if (ctx.tick - this.lastGuardOrder < secondsToTicks(BOT.guardOrderEvery)) return null;
    const p = this.threatPoint(ctx);
    if (!p) return null;
    const guards = ownUnits(ctx.cur).filter(isGuard);
    const away = guards.filter((g) => dist(g, p) > 8 && g.state !== 2);
    if (away.length === 0) return null;
    if (this.guardPoint && dist(this.guardPoint, p) < 4 && away.length < guards.length / 2)
      return null;
    this.lastGuardOrder = ctx.tick;
    this.guardPoint = p;
    // U3-3: guards take a defence line across the threat direction (front away from the core).
    const ox = p.x - MAP.core.center.x;
    const oz = p.z - MAP.core.center.z;
    const ol = Math.hypot(ox, oz) || 1;
    const ux = -oz / ol;
    const uz = ox / ol;
    const half = Math.min(7, Math.max(2, away.length * 0.55));
    return {
      t: 'order',
      unitIds: away.map((g) => g.id),
      kind: 'attackMove',
      point: p,
      layer: 0,
      formation: {
        p0: { x: p.x - ux * half, z: p.z - uz * half },
        p1: { x: p.x + ux * half, z: p.z + uz * half },
        preset: 'line',
      },
    };
  }

  /** Layout items that were locked in PREP, placed once their building stands. */
  private catchUp(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.phase !== 'BATTLE') return null;
    for (const item of LAYOUTS[ctx.P.layout]) {
      const key = `${item.type}@${item.cell.x},${item.cell.z}`;
      if (this.placed.has(key) || !available(v, item.type)) continue;
      if (v.gold < STRUCTURE_STATS[item.type].cost + this.builder.reserve(ctx)) return null;
      return placeCmd(item);
    }
    return null;
  }

  /** Traps (and, Hard, towers) on the routes of the last 2 waves. */
  private reactionBuild(ctx: BotContext): Command | null {
    if (!ctx.P.trapReaction) return null;
    const v = ctx.cur;
    const recent = [...new Set(this.routes.slice(-2))];
    for (const r of recent) {
      const items = [
        ...(ctx.P.adaptRoutes && v.phase === 'BATTLE' ? ROUTE_TOWERS[r] : []),
        ...ROUTE_TRAPS[r],
      ];
      for (const it of items) {
        const key = `${it.type}@${it.cell.x},${it.cell.z}`;
        if (this.placed.has(key) || !available(v, it.type)) continue;
        const need = STRUCTURE_STATS[it.type].cost + ctx.P.repairReserve / 2;
        if (v.gold < need + this.builder.reserve(ctx)) return null;
        return placeCmd(it);
      }
    }
    return null;
  }

  /**
   * Hard raids (v1.1 §7, rare): the hero attacks a revealed forward Lumber Camp while no ATT
   * unit is seen near it or at the castle. Returns the hero goal while a raid runs.
   */
  heroGoal(ctx: BotContext): { x: number; z: number } | null {
    const v = ctx.cur;
    if (!ctx.P.raids || v.phase !== 'BATTLE' || this.battleStart < 0) return null;
    const R = BOT.raid;
    const hero = v.ownHero ? v.entities.find((e) => e.id === v.ownHero!.id) : undefined;
    if (this.raid) {
      const foes = enemyCombatants(ctx.seen);
      const hurt = !hero || hero.hp < hero.maxHp * R.abortHp;
      const met = hero && foes.some((e) => dist(e, hero) <= BOT.microRadius * 2);
      const camp = enemyStructures(ctx.seen).some(
        (b) => b.type === 'lumberCamp' && dist(b, this.raid!.at) < 4 && b.hp > 0,
      );
      if (ctx.tick > this.raid.until || hurt || met || !camp) this.raid = null;
      else return this.raid.at;
      return null;
    }
    if (this.raidsDone >= 1 || !hero || !v.ownHero?.alive || v.ownHero.heroMode) return null;
    if (ctx.tick - this.battleStart < secondsToTicks(R.minElapsed)) return null;
    if (ctx.tick - this.lastRaidCheck < secondsToTicks(R.checkEvery)) return null;
    this.lastRaidCheck = ctx.tick;
    if (hero.hp < hero.maxHp * 0.9) return null;
    const foes = enemyCombatants(ctx.seen);
    // The attack must be away from the castle (nothing near the main gate or inside).
    const gate = MAP.routes.R1[MAP.routes.R1.length - 1] ?? MAP.core.center;
    if (foes.some((e) => dist(e, gate) <= R.homeRadius || insideOuterWall(e))) return null;
    const camp = enemyStructures(ctx.seen)
      .filter((b) => b.type === 'lumberCamp' && b.hp > 0 && !isRubble(b))
      .filter((b) => !foes.some((e) => dist(e, b) <= R.awayRadius))
      .sort((a, b) => dist(a, hero) - dist(b, hero))[0];
    if (!camp || ctx.rng.next() >= R.chance) return null;
    this.raidsDone++;
    this.raid = { at: { x: camp.x, z: camp.z }, until: ctx.tick + secondsToTicks(R.maxSeconds) };
    return this.raid.at;
  }

  private buyGuards(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (!ctx.P.battleGuards) return null;
    const types = (['footman', 'crossbowman'] as DefGuardType[]).filter(
      (g) => g === 'footman' || available(v, g),
    );
    const t = types[this.nextGuardType % types.length]!;
    const cost = UNIT_STATS[t].cost;
    if (v.gold < BOT.battleGuardGold + ctx.P.repairReserve + this.builder.reserve(ctx)) return null;
    const live = ownUnits(v).filter(isGuard).length;
    if (live + 2 > GLOBAL.maxDefenderGuards) return null;
    const n = Math.min(
      2,
      Math.floor((v.gold - ctx.P.repairReserve - this.builder.reserve(ctx)) / cost),
    );
    if (n < 1) return null;
    this.nextGuardType++;
    return { t: 'buyGuard', guardType: t, count: n, spawn: 'core' };
  }
}
