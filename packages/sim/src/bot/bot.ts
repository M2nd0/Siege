import {
  BOT,
  HERO,
  UNIT_STATS,
  createRng,
  type BotLevel,
  type BotLevelParams,
  type BotPlanId,
  type Command,
  type CommandResult,
  type HeroClass,
  type HeroInput,
  type PlayerIdx,
  type PlayerView,
  type Rng,
} from '@siege/shared';
import type { BotController, BotFactory } from '../match/match';
import { secondsToTicks } from '../time';
import { AttBrain } from './attBrain';
import type { BotContext, BotOptions } from './context';
import { DefBrain } from './defBrain';
import { HeroBrain } from './heroBrain';

/** Murmur3 finalizer: decorrelates the bot RNG from consecutive match seeds. */
function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function mixSeed(seed: number, player: PlayerIdx): number {
  return fmix(fmix(seed >>> 0) ^ Math.imul(player + 1, 0x9e3779b9)) | 0;
}

/** The queue is unbounded for players; bots stop buying when this many units wait. */
const BOT_MAX_QUEUE = 10;

export interface BotOutput {
  commands: Command[];
  heroInputs: HeroInput[];
}

/**
 * Bot player (TECH_PLAN §12). `update` receives only the fog-filtered `PlayerView` (the same
 * data a client gets) and returns at most one commander command per call, within the
 * difficulty's commands-per-second budget, plus hero input frames while in hero mode.
 */
export class BotPlayer implements BotController {
  readonly player: PlayerIdx;
  readonly level: BotLevel;
  readonly params: BotLevelParams;
  private readonly rng: Rng;
  private readonly att: AttBrain;
  private readonly def: DefBrain;
  private readonly hero = new HeroBrain();
  private history: PlayerView[] = [];
  /** Ticks of the commands sent in the last second (budget window). */
  private sent: number[] = [];
  private failsInARow = 0;
  private backoffUntil = -1;
  private tick = 0;
  private ctx: BotContext | null = null;
  private lastRound = -1;
  private lastSide: string | null = null;

  constructor(player: PlayerIdx, level: BotLevel, opts: BotOptions = {}) {
    this.player = player;
    this.level = level;
    this.params = BOT.levels[level];
    this.rng = createRng(mixSeed(opts.seed ?? 1, player));
    this.att = new AttBrain(opts.heroClass);
    this.def = new DefBrain(opts.heroClass);
  }

  /** Commands sent in the last 20 ticks (1 s) at `tick`. */
  private budgetLeft(tick: number): number {
    const window = secondsToTicks(1);
    this.sent = this.sent.filter((t) => t > tick - window);
    return this.params.maxCommandsPerSecond - this.sent.length;
  }

  private delayedView(view: PlayerView): PlayerView {
    const delay = secondsToTicks(this.params.reactionDelay);
    this.history.push(view);
    while (this.history.length > 1 && this.history[1]!.tick <= view.tick - delay) {
      this.history.shift();
    }
    const old = this.history[0]!;
    // A new round starts from a fresh world: never react to the previous one.
    return old.round === view.round && old.side === view.side ? old : view;
  }

  /**
   * Units are paid when their production starts, so the gold of already queued units is not
   * available for new purchases or buildings: the brains see `gold` minus the queue's cost.
   */
  private netOfQueue(view: PlayerView): PlayerView {
    if (view.queue.length === 0) return view;
    const owed = view.queue.reduce((n, q) => n + UNIT_STATS[q.unitType].cost, 0);
    return { ...view, gold: view.gold - owed };
  }

  update(view: PlayerView, nowTick: number): BotOutput {
    this.tick = nowTick;
    if (view.round !== this.lastRound || view.side !== this.lastSide) {
      this.lastRound = view.round;
      this.lastSide = view.side;
      this.history = [];
      this.hero.reset();
    }
    const seen = this.delayedView(view);
    const ctx: BotContext = {
      level: this.level,
      P: this.params,
      player: this.player,
      rng: this.rng,
      cur: this.netOfQueue(view),
      seen,
      tick: nowTick,
      rally: null,
      heroGoal: null,
    };
    if (view.side === 'ATT') {
      ctx.rally = this.att.rally(ctx);
      ctx.heroGoal = this.att.heroGoal(ctx);
    } else ctx.heroGoal = this.def.heroGoal(ctx);
    this.ctx = ctx;
    const out: BotOutput = { commands: [], heroInputs: [] };
    const inHero = view.ownHero?.heroMode === true;
    if (inHero) {
      out.heroInputs = this.hero.frames(ctx, HERO.inputsPerTick * BOT.thinkEveryTicks);
    }
    if (nowTick < this.backoffUntil || this.budgetLeft(nowTick) <= 0) return out;
    const brain = view.side === 'ATT' ? this.att : this.def;
    let cmd = this.hero.modeCommand(ctx) ?? brain.next(ctx) ?? this.heroOrder(ctx);
    // Production is 1 s per unit: a bot that buys faster than that only piles up a long queue.
    if (
      cmd &&
      (cmd.t === 'buyUnits' || cmd.t === 'buyGuard') &&
      view.queue.length + cmd.count > BOT_MAX_QUEUE
    )
      cmd = null;
    if (cmd) {
      this.sent.push(nowTick);
      out.commands.push(cmd);
    }
    return out;
  }

  private heroOrder(ctx: BotContext): Command | null {
    if (ctx.cur.phase !== 'BATTLE' && ctx.cur.phase !== 'OVERTIME') return null;
    return this.hero.next(ctx);
  }

  /** Result of a command this bot sent (§12.3: back off 5 s after 2 invalid in a row). */
  onResult(cmd: Command, res: CommandResult): void {
    const ctx = this.ctx;
    if (res.ok) this.failsInARow = 0;
    else if (++this.failsInARow >= BOT.invalidInARow) {
      this.failsInARow = 0;
      this.backoffUntil = this.tick + secondsToTicks(BOT.invalidBackoff);
    }
    if (!ctx) return;
    this.hero.onResult(cmd, res);
    (ctx.cur.side === 'ATT' ? this.att : this.def).onResult(cmd, res);
  }

  /** ATT plan of the current round (null when defending or on Easy). */
  plan(): BotPlanId | null {
    return this.att.currentPlan();
  }

  /** Hero goal override of the last think (raid response / raid), for tests and logs. */
  heroGoalNow(): { x: number; z: number } | null {
    return this.ctx?.heroGoal ?? null;
  }

  /** True while backing off after rejected commands (tests, logs). */
  backingOff(tick: number): boolean {
    return tick < this.backoffUntil;
  }
}

/** Factory for `MatchConfig.botFactory`; each bot gets its own seeded RNG. */
export function createBotFactory(
  seed: number,
  heroClass: Partial<Record<PlayerIdx, HeroClass>> = {},
): BotFactory {
  return (player, difficulty) =>
    new BotPlayer(player, difficulty, { seed, heroClass: heroClass[player] });
}
