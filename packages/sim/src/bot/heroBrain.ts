import {
  BOT,
  COMBAT,
  HERO,
  HERO_ABILITIES,
  HERO_AI,
  HERO_CLASSES,
  HeroButton,
  type Command,
  type CommandResult,
  type HeroClass,
  type HeroInput,
  type PlayerView,
  type Side,
  type ViewEntity,
} from '@siege/shared';
import { secondsToTicks } from '../time';
import type { BotContext } from './context';
import {
  MAP,
  dist,
  enemyCombatants,
  entityById,
  insideOuterWall,
  isRubble,
  isSiege,
  ownUnits,
} from './perception';

/** Hero class choice (TECH_PLAN §12.3). */
export function chooseHeroClass(ctx: BotContext, side: Side): HeroClass {
  const prefs = ctx.P.heroPrefs;
  if (!prefs || ctx.rng.next() < BOT.heroRandomChance) return ctx.rng.pick(HERO_CLASSES);
  return ctx.rng.pick(prefs[side]);
}

const GATE_CHAIN = ['map_gate', 'map_inner_gate', 'core'] as const;

/** Next gate on the way to the core, or the core (all map structures are always visible). */
function nextGate(view: PlayerView, rejected: ReadonlySet<number> = new Set()): ViewEntity | null {
  for (const t of GATE_CHAIN) {
    const s = view.entities.find(
      (e) =>
        e.kind === 'Structure' &&
        e.side !== view.side &&
        e.type === t &&
        !isRubble(e) &&
        !rejected.has(e.id),
    );
    if (s) return s;
  }
  return null;
}

export function enemyCore(view: PlayerView): ViewEntity | null {
  return (
    view.entities.find(
      (e) => e.kind === 'Structure' && e.type === 'core' && e.side !== view.side,
    ) ?? null
  );
}

type HeroGoal =
  | { kind: 'target'; id: number; at: { x: number; z: number } }
  | { kind: 'point'; at: { x: number; z: number } };

/**
 * Hero commander orders (TECH_PLAN §12.2 "hero target") and the hero-mode pilot for Medium/Hard
 * (player multiplier: the bot sends 60 Hz input frames like a player while fighting).
 */
export class HeroBrain {
  private lastOrderTick = -1e9;
  private lastGoal: HeroGoal | null = null;
  /** Structures the server refused as an Attack target (round-local, cleared by `reset`). */
  private readonly rejected = new Set<number>();
  private seq = 0;
  private idleSince = -1;
  private stuckRef: { x: number; z: number; tick: number } | null = null;
  private noPilotUntil = 0;
  private bowFrames = 0;
  private wantMode: boolean | null = null;

  reset(): void {
    this.lastOrderTick = -1e9;
    this.lastGoal = null;
    this.rejected.clear();
    this.idleSince = -1;
    this.stuckRef = null;
    this.noPilotUntil = 0;
    this.wantMode = null;
  }

  // ------------------------------------------------------------ commander layer

  private goal(ctx: BotContext, hero: ViewEntity): HeroGoal | null {
    const v = ctx.seen;
    const att = v.side === 'ATT';
    const foes = enemyCombatants(v);
    if (ctx.heroGoal) return { kind: 'point', at: ctx.heroGoal };
    switch (ctx.P.heroTarget) {
      case 'nearestFight': {
        // Commits to the current fight until no enemy is left near it, then the nearest one.
        const cur = this.lastGoal;
        if (cur?.kind === 'point') {
          const stay = foes.filter((e) => dist(e, cur.at) <= BOT.fightCommitRadius);
          if (stay.length > 0) {
            const c = stay.sort((a, b) => dist(a, cur.at) - dist(b, cur.at))[0]!;
            return { kind: 'point', at: { x: c.x, z: c.z } };
          }
        }
        let best: ViewEntity | null = null;
        for (const e of foes) if (!best || dist(e, hero) < dist(best, hero)) best = e;
        if (best) return { kind: 'point', at: { x: best.x, z: best.z } };
        break;
      }
      case 'mostAllies': {
        const f = this.fightWithMostAllies(ctx, hero, foes);
        if (f) return f;
        break;
      }
      case 'objective': {
        if (att) {
          const own = ctx.cur.ownHero?.heroClass;
          const g = nextGate(v, this.rejected);
          // A Thief plants its charge once the core is reachable.
          if (own === 'thief' && g?.type === 'core') return { kind: 'target', id: g.id, at: g };
          // Fight beside the army; with nothing to fight, wait at the plan's rally point.
          const f = this.fightWithMostAllies(ctx, hero, foes);
          if (f) return f;
          if (ctx.rally && g?.type === 'map_gate') return { kind: 'point', at: ctx.rally };
          if (g) return { kind: 'target', id: g.id, at: g };
        } else {
          const siege = foes.filter(isSiege).sort((a, b) => dist(a, hero) - dist(b, hero))[0];
          if (siege) return { kind: 'target', id: siege.id, at: siege };
          // The exit is only known once the tunnel is open (its head is then the exit).
          if (v.tunnel?.open) return { kind: 'point', at: v.tunnel.head };
          const inside = foes
            .filter((e) => insideOuterWall(e))
            .sort((a, b) => dist(a, MAP.core.center) - dist(b, MAP.core.center))[0];
          if (inside) return { kind: 'point', at: { x: inside.x, z: inside.z } };
        }
        break;
      }
    }
    // Default: ATT pushes to the main gate; DEF holds at its spawn beside the core.
    if (att) {
      const g = nextGate(v, this.rejected);
      return g ? { kind: 'target', id: g.id, at: g } : null;
    }
    return { kind: 'point', at: MAP.defenderSpawn };
  }

  /** The enemy fighter with the most own units within 10 m (ties: the nearest). */
  private fightWithMostAllies(
    ctx: BotContext,
    hero: ViewEntity,
    foes: readonly ViewEntity[],
  ): HeroGoal | null {
    const mine = ownUnits(ctx.cur);
    let best: { e: ViewEntity; n: number } | null = null;
    for (const e of foes) {
      const n = mine.filter((u) => dist(u, e) <= 10).length;
      if (!best || n > best.n || (n === best.n && dist(e, hero) < dist(best.e, hero)))
        best = { e, n };
    }
    return best ? { kind: 'point', at: { x: best.e.x, z: best.e.z } } : null;
  }

  /** A commander `order` for the AI-controlled hero, when its goal changed or is stale. */
  next(ctx: BotContext): Command | null {
    const own = ctx.cur.ownHero;
    if (!own || !own.alive || own.heroMode) return null;
    const hero = entityById(ctx.cur, own.id);
    if (!hero || hero.hp < hero.maxHp * BOT.heroLowHp) return null;
    const g = this.goal(ctx, hero);
    if (!g) return null;
    const same =
      this.lastGoal &&
      this.lastGoal.kind === g.kind &&
      (g.kind === 'target'
        ? this.lastGoal.kind === 'target' && this.lastGoal.id === g.id
        : dist(this.lastGoal.at, g.at) < BOT.heroRetargetDist);
    const stale = ctx.tick - this.lastOrderTick >= secondsToTicks(BOT.heroOrderEvery);
    if (same && !stale) return null;
    if (g.kind === 'point' && dist(hero, g.at) < 3 && same) return null;
    this.lastGoal = g;
    this.lastOrderTick = ctx.tick;
    return g.kind === 'target'
      ? { t: 'order', unitIds: [hero.id], kind: 'attackTarget', targetId: g.id as never }
      : { t: 'order', unitIds: [hero.id], kind: 'attackMove', point: { x: g.at.x, z: g.at.z } };
  }

  onResult(cmd: Command, res: CommandResult): void {
    if (!res.ok && cmd.t === 'order') {
      this.lastGoal = null;
      // A gate the server refuses as a target (already fallen, the view lags) is not tried again.
      if (cmd.kind === 'attackTarget' && cmd.targetId !== undefined)
        this.rejected.add(cmd.targetId);
    }
    if (cmd.t === 'heroMode') this.wantMode = null;
  }

  // ------------------------------------------------------------ hero mode pilot

  /** Objective structure for the Hard ultimates (Knight Charge, Thief Plant Charge). */
  private ultTarget(ctx: BotContext, hero: ViewEntity, cls: HeroClass): ViewEntity | null {
    if (!ctx.P.heroUltimate || ctx.cur.side !== 'ATT') return null;
    if (cls === 'thief') {
      const c = enemyCore(ctx.cur);
      return c && dist(c, hero) <= HERO_ABILITIES.thief.plantCharge.coreRange + 6 ? c : null;
    }
    if (cls === 'knight') {
      const g = nextGate(ctx.cur);
      return g && g.type !== 'core' && dist(g, hero) <= BOT.pilot.chargeRange + 4 ? g : null;
    }
    return null;
  }

  private pilotTarget(ctx: BotContext, hero: ViewEntity, range: number): ViewEntity | null {
    let best: ViewEntity | null = null;
    for (const e of enemyCombatants(ctx.cur)) {
      if (e.layer !== hero.layer) continue;
      const d = dist(e, hero);
      if (d <= range && (!best || d < dist(best, hero))) best = e;
    }
    return best;
  }

  /** `heroMode` toggle wanted by the pilot (null = none). Has priority over other commands. */
  modeCommand(ctx: BotContext): Command | null {
    const own = ctx.cur.ownHero;
    if (!ctx.P.heroPilot || !own || !own.alive || own.toggleIn > 0 || own.exitIn > 0) return null;
    if (ctx.cur.phase !== 'BATTLE' && ctx.cur.phase !== 'OVERTIME') return null;
    const hero = entityById(ctx.cur, own.id);
    if (!hero) return null;
    const low = hero.hp < hero.maxHp * BOT.heroLowHp;
    if (!own.heroMode) {
      if (low || ctx.tick < this.noPilotUntil) return null;
      const t =
        this.ultTarget(ctx, hero, own.heroClass) ??
        this.pilotTarget(ctx, hero, BOT.pilot.enterRange);
      if (!t) return null;
      this.idleSince = -1;
      this.stuckRef = null;
      return this.wantMode === true ? null : ((this.wantMode = true), { t: 'heroMode', on: true });
    }
    const idleTooLong =
      this.idleSince >= 0 && ctx.tick - this.idleSince >= secondsToTicks(BOT.pilot.idleSeconds);
    const stuck = ctx.tick < this.noPilotUntil;
    if (low || idleTooLong || stuck) {
      return this.wantMode === false
        ? null
        : ((this.wantMode = false), { t: 'heroMode', on: false });
    }
    return null;
  }

  /** Input frames for the next `count` 60 Hz substeps while in hero mode. */
  frames(ctx: BotContext, count: number): HeroInput[] {
    const own = ctx.cur.ownHero;
    if (!own || !own.alive || !own.heroMode) return [];
    const hero = entityById(ctx.cur, own.id);
    if (!hero) return [];
    const cls = own.heroClass;
    const cds = hero.hero?.abilityCooldowns ?? [0, 0, 0];
    const ult = this.ultTarget(ctx, hero, cls);
    const target = ult ?? this.pilotTarget(ctx, hero, BOT.pilot.exitRange);
    if (!target) {
      if (this.idleSince < 0) this.idleSince = ctx.tick;
      return this.build(hero, null, null, 0, count);
    }
    this.idleSince = -1;

    const d = dist(target, hero);
    const surf = target.kind === 'Structure' ? d - 2.5 : d - 0.8;
    const melee = cls === 'knight' || cls === 'thief';
    const range =
      cls === 'knight'
        ? HERO_ABILITIES.knight.sword.range
        : cls === 'thief'
          ? HERO_ABILITIES.thief.dagger.range
          : HERO_AI.rangedRange[cls];
    const want = melee ? range - 0.3 : range * HERO_AI.rangedKeepFraction;
    let moveDir: { x: number; z: number } | null =
      surf > want ? { x: target.x - hero.x, z: target.z - hero.z } : null;
    let buttons = 0;

    if (ult && cls === 'thief') {
      // Plant Charge: walk into range, then stand still and channel.
      const inRange = d <= HERO_ABILITIES.thief.plantCharge.coreRange - 1;
      moveDir = inRange ? null : { x: target.x - hero.x, z: target.z - hero.z };
      if (inRange && cds[2] === 0) buttons |= HeroButton.R;
    } else if (ult && cls === 'knight') {
      if (d <= BOT.pilot.chargeRange && cds[2] === 0) buttons |= HeroButton.R;
      else if (surf <= range) buttons |= HeroButton.LMB;
    } else if (surf <= range) {
      if (cls === 'archer') {
        this.bowFrames += count;
        if (this.bowFrames < BOT.pilot.bowHold / HERO.inputDt) buttons |= HeroButton.LMB;
        else this.bowFrames = 0;
      } else {
        buttons |= HeroButton.LMB;
      }
      buttons |= this.abilityButtons(ctx, hero, cls, target, cds);
    }
    this.trackStuck(ctx, hero, moveDir !== null);
    const look = {
      x: target.x,
      y: target.y + (target.kind === 'Structure' ? 2 : COMBAT.bodyCenterHeight),
      z: target.z,
    };
    return this.build(hero, moveDir, look, buttons, count, cls);
  }

  private abilityButtons(
    ctx: BotContext,
    hero: ViewEntity,
    cls: HeroClass,
    target: ViewEntity,
    cds: readonly number[],
  ): number {
    const foes = enemyCombatants(ctx.cur);
    const near = (p: { x: number; z: number }, r: number): ViewEntity[] =>
      foes.filter((e) => dist(e, p) <= r);
    const worth = (g: readonly ViewEntity[]): boolean =>
      g.length >= HERO_AI.abilityMinEnemies || g.some((e) => e.kind === 'Hero');
    const d = dist(target, hero);
    let b = 0;
    const A = HERO_ABILITIES;
    switch (cls) {
      case 'knight':
        if (cds[0] === 0 && worth(near(hero, A.knight.shieldBash.range))) b |= HeroButton.Q;
        if (cds[1] === 0 && worth(near(hero, A.knight.warCry.radius))) b |= HeroButton.E;
        break;
      case 'archer':
        if (cds[0] === 0 && worth(near(target, 4))) b |= HeroButton.Q;
        if (cds[1] === 0 && worth(near(target, 4))) b |= HeroButton.E;
        if (
          ctx.P.heroUltimate &&
          cds[2] === 0 &&
          d <= A.archer.arrowRain.range &&
          near(target, A.archer.arrowRain.radius).length >= BOT.pilot.ultMinEnemies
        )
          b |= HeroButton.R;
        break;
      case 'mage':
        if (
          cds[0] === 0 &&
          d <= A.mage.fireball.range &&
          worth(near(target, A.mage.fireball.radius))
        )
          b |= HeroButton.Q;
        if (
          cds[1] === 0 &&
          d <= A.mage.iceBlast.range &&
          worth(near(target, A.mage.iceBlast.radius))
        )
          b |= HeroButton.E;
        if (
          ctx.P.heroUltimate &&
          cds[2] === 0 &&
          d <= A.mage.meteor.range &&
          near(target, A.mage.meteor.radius).length >= BOT.pilot.ultMinEnemies
        )
          b |= HeroButton.R;
        break;
      case 'thief':
        if (cds[0] === 0 && worth(near(hero, A.thief.disarmTraps.radius))) b |= HeroButton.Q;
        if (
          cds[1] === 0 &&
          (isSiege(target) || ctx.cur.side === 'ATT') &&
          d <= A.thief.sabotage.range
        )
          b |= HeroButton.E;
        if (
          ctx.P.heroUltimate &&
          cds[2] === 0 &&
          hero.hp < hero.maxHp * 0.5 &&
          near(hero, 8).length >= 3
        )
          b |= HeroButton.R;
        break;
    }
    return b;
  }

  private trackStuck(ctx: BotContext, hero: ViewEntity, walking: boolean): void {
    if (!walking) {
      this.stuckRef = null;
      return;
    }
    const ref = this.stuckRef;
    if (!ref) {
      this.stuckRef = { x: hero.x, z: hero.z, tick: ctx.tick };
      return;
    }
    if (ctx.tick - ref.tick < secondsToTicks(BOT.pilot.stuckSeconds)) return;
    if (dist(ref, hero) < BOT.pilot.stuckDist) {
      this.noPilotUntil = ctx.tick + secondsToTicks(BOT.pilot.stuckCooldown);
    }
    this.stuckRef = { x: hero.x, z: hero.z, tick: ctx.tick };
  }

  private build(
    hero: ViewEntity,
    dir: { x: number; z: number } | null,
    look: { x: number; y: number; z: number } | null,
    buttons: number,
    count: number,
    cls?: HeroClass,
  ): HeroInput[] {
    let yaw = hero.yaw;
    let pitch = 0;
    if (look) {
      const dx = look.x - hero.x;
      const dz = look.z - hero.z;
      const d = Math.max(Math.hypot(dx, dz), 1e-3);
      yaw = Math.atan2(dx, dz);
      pitch = Math.atan2(look.y - (hero.y + HERO.eyeHeight), d);
      if (cls === 'archer') {
        const b = HERO_ABILITIES.archer.bow;
        const t = d / b.speed;
        pitch += Math.atan2(0.5 * b.gravity * t * t, d);
      }
    } else if (dir && Math.hypot(dir.x, dir.z) > 1e-3) {
      yaw = Math.atan2(dir.x, dir.z);
    }
    let mx = 0;
    let mz = 0;
    if (dir) {
      const l = Math.hypot(dir.x, dir.z);
      if (l > 1e-3) {
        const ux = dir.x / l;
        const uz = dir.z / l;
        mz = ux * Math.sin(yaw) + uz * Math.cos(yaw);
        mx = -ux * Math.cos(yaw) + uz * Math.sin(yaw);
      }
    }
    const out: HeroInput[] = [];
    for (let i = 0; i < count; i++) {
      out.push({ seq: ++this.seq, dt: HERO.inputDt, moveX: mx, moveZ: mz, yaw, pitch, buttons });
    }
    return out;
  }
}
