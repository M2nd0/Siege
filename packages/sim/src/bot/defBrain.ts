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
} from '@siege/shared';
import { secondsToTicks } from '../time';
import type { BotContext, Brain } from './context';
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
  }

  next(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.round !== this.round) this.resetRound(ctx);
    if (v.phase === 'PREP') return this.prep(ctx);
    if (v.phase === 'BATTLE' || v.phase === 'OVERTIME') return this.battle(ctx);
    return null;
  }

  onResult(cmd: Command, res: CommandResult): void {
    if (cmd.t === 'place') {
      // Done or impossible: either way, do not try this item again this round.
      this.placed.add(`${cmd.structureType}@${cmd.cell.x},${cmd.cell.z}`);
    }
    if (!res.ok && cmd.t === 'order') this.guardPoint = null;
  }

  // ------------------------------------------------------------ PREP

  private prep(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (this.hero && v.heroPicks.own !== this.hero) return { t: 'pickHero', heroClass: this.hero };
    const layout = LAYOUTS[ctx.P.layout];
    while (this.layoutIdx < layout.length) {
      const item = layout[this.layoutIdx++]!;
      if (v.gold < STRUCTURE_STATS[item.type].cost) continue;
      return placeCmd(item);
    }
    for (const [type, want] of Object.entries(ctx.P.guards)) {
      if (this.guardsBought.has(type)) continue;
      this.guardsBought.add(type);
      const cost = UNIT_STATS[type as DefGuardType].cost;
      const n = Math.min(want ?? 0, Math.floor((v.gold - ctx.P.repairReserve) / cost));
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
    this.observe(ctx);
    return (
      this.repairCommand(ctx) ??
      this.rebuildCommand(ctx) ??
      this.guardOrder(ctx) ??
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
          ? ECONOMY.rebuildGate.cost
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
    if (s.tunnel?.exitWarning || (s.tunnel && s.tunnel.open)) return ROUTE_DEFENSE_POINT.R3;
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
    return { t: 'order', unitIds: away.map((g) => g.id), kind: 'attackMove', point: p, layer: 0 };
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
        if (this.placed.has(key)) continue;
        if (v.gold < STRUCTURE_STATS[it.type].cost + ctx.P.repairReserve / 2) return null;
        return placeCmd(it);
      }
    }
    return null;
  }

  private buyGuards(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (!ctx.P.battleGuards) return null;
    const types: DefGuardType[] = ['footman', 'crossbowman'];
    const t = types[this.nextGuardType % types.length]!;
    const cost = UNIT_STATS[t].cost;
    if (v.gold < BOT.battleGuardGold + ctx.P.repairReserve) return null;
    const live = ownUnits(v).filter(isGuard).length;
    if (live + 2 > GLOBAL.maxDefenderGuards) return null;
    const n = Math.min(2, Math.floor((v.gold - ctx.P.repairReserve) / cost));
    if (n < 1) return null;
    this.nextGuardType++;
    return { t: 'buyGuard', guardType: t, count: n, spawn: 'core' };
  }
}
