import { finishedBuildingTypes, hasFinished } from '../economy/tech';
import {
  COMMAND_RULES,
  GLOBAL,
  HERO,
  HERO_CLASSES,
  createRng,
  otherPlayer,
  otherSide,
  reject,
  type BotLevel,
  type Command,
  type CommandResult,
  type EntityId,
  type HeroClass,
  type MapDocument,
  type HeroInput,
  type Phase,
  type PlayerIdx,
  type PlayerView,
  type Rng,
  type Side,
} from '@siege/shared';
import { loadoutOf } from '../abilities/abilities';
import { incomeOf, spend, spentFraction, spentQuarter } from '../economy/economy';
import { processQueues, produceProgress } from '../economy/queue';
import { updateVisibility } from '../fog/visibility';
import { visibleEntitiesFor } from '../fog/view';
import { secondsToTicks, TICK_DT } from '../time';
import { tunnelViewFor } from '../tunnel/tunnel';
import { bannersFor } from '../waves/banner';
import { waveUnits } from '../waves/waves';
import type { MatchEndReason, RoundEndReason, SimEvent } from '../world/events';
import { stepWorld } from '../world/step';
import {
  cleanupDead,
  collectUnits,
  createWorld,
  drainEvents,
  getCore,
  updateNav,
  type World,
} from '../world/world';
import { ownHeroView, queueHeroInputs, setHeroMode, spawnHero, spawnHeroes } from '../hero/state';
import { applyWorldCommand } from './commands';
import { attackerOfRound, decideMatchWinner, isMatchOver } from './flow';

export type BotDifficulty = BotLevel;

/** A bot driving one player slot (TECH_PLAN §12.1; `BotPlayer` in `bot/bot.ts`). */
export interface BotController {
  update(view: PlayerView, nowTick: number): { commands: Command[]; heroInputs: HeroInput[] };
  /** Result of each command the bot returned (invalid-command back-off, §12.3). */
  onResult?(cmd: Command, res: CommandResult): void;
}
export type BotFactory = (player: PlayerIdx, difficulty: BotDifficulty) => BotController;

export interface MatchConfig {
  seed: number;
  mapId?: string;
  /** Map document to play (see WorldConfig.mapDoc). */
  mapDoc?: MapDocument;
  /** Attacker of round 1; omitted = seeded coin flip (TECH_PLAN §5.11). */
  firstAttacker?: PlayerIdx;
  /** Creates bots for `setControlledByBot` (autopilot, bot matches). */
  botFactory?: BotFactory;
  clock?: () => number;
  /** Per-phase duration overrides in seconds (dev `fast=1`: PREP 5 s, TECH_PLAN §15.4). */
  phaseSeconds?: Partial<Record<Phase, number>>;
  /** Tests/tools only: let non-bot players use wave commands (humans normally cannot). */
  humanWaves?: boolean;
  /** Tests only: false turns off the v1.1 tech tree (start buildings, tech locks). */
  techLocks?: boolean;
}

export interface RoundResult {
  round: number;
  attacker: PlayerIdx;
  winner: PlayerIdx;
  reason: RoundEndReason;
  /** Damage the attacker dealt to the core this round. */
  coreDamage: number;
  /** Ticks spent in BATTLE + OVERTIME. */
  battleTicks: number;
  overtime: boolean;
  /** Kills (units and structures) per player this round. */
  kills: [number, number];
  /** Per-player stats for daily challenges (TECH_PLAN §10.4). */
  stats: [RoundStats, RoundStats];
}

/** What one player did in a round; feeds the daily challenges in `record_match`. */
export interface RoundStats {
  heroKills: number;
  wallsDestroyed: number;
  wavesRepelled: number;
  chargesPlanted: number;
  tunnelsOpened: number;
}

const newRoundStats = (): RoundStats => ({
  heroKills: 0,
  wallsDestroyed: 0,
  wavesRepelled: 0,
  chargesPlanted: 0,
  tunnelsOpened: 0,
});

const WALL_TYPES: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'woodWall',
  'stoneWall',
]);

export interface MatchResult {
  /** null = aborted (both disconnected). */
  winner: PlayerIdx | null;
  reason: MatchEndReason;
  score: [number, number];
  rounds: RoundResult[];
  coreDamage: [number, number];
}

const PHASE_SECONDS: Partial<Record<Phase, number>> = {
  PREP: GLOBAL.prepSeconds,
  COUNTDOWN: GLOBAL.countdownSeconds,
  BATTLE: GLOBAL.battleSeconds,
  OVERTIME: GLOBAL.overtimeSeconds,
  ROUND_END: GLOBAL.roundEndSeconds,
};

/** Meta commands handled by the match itself; the rest go to `applyWorldCommand`. */
/** Wave commands: bots only (humans command their units directly). */
const WAVE_COMMANDS: ReadonlySet<string> = new Set([
  'saveTemplate',
  'sendWave',
  'redirectWave',
  'cancelWave',
]);

/** Map structures whose first destruction extends BATTLE (outer wall segments, main gate). */
const BREACH_BONUS_TYPES: ReadonlySet<string> = new Set(['map_wall', 'map_wall_weak', 'map_gate']);

const META: ReadonlySet<string> = new Set([
  'pickHero',
  'ready',
  'heroMode',
  'surrenderRound',
  'surrenderMatch',
]);

/**
 * One match (TECH_PLAN §5.1 public API, §5.11 state machine, §5.12 surrender/disconnect).
 * Each round runs in a fresh `World`; entity ids, the tick counter and wave templates carry
 * over.
 */
export class Match {
  readonly cfg: MatchConfig;
  readonly firstAttacker: PlayerIdx;
  world: World;
  phase: Phase = 'LOBBY';
  /** Ticks left in the current phase. */
  phaseTicksLeft = 0;
  round = 1;
  score: [number, number] = [0, 0];
  coreDamage: [number, number] = [0, 0];
  rounds: RoundResult[] = [];
  result: MatchResult | null = null;
  ready: [boolean, boolean] = [false, false];
  heroPick: [HeroClass | null, HeroClass | null] = [null, null];
  overtimeUsed = false;
  /** The +3 min breach bonus was added this round (GLOBAL.breachBonusSeconds). */
  breachBonusUsed = false;
  private readonly rng: Rng;
  /** Set while bot commands are applied: only bots may use waves (DECISIONS "No human waves"). */
  private applyingBot = false;
  private events: SimEvent[] = [];
  private bots: [BotController | null, BotController | null] = [null, null];
  private botDifficulty: [BotDifficulty | null, BotDifficulty | null] = [null, null];
  private roundCoreDamage = 0;
  private roundKills: [number, number] = [0, 0];
  private roundStats: [RoundStats, RoundStats] = [newRoundStats(), newRoundStats()];
  private heroIds = new Set<number>();
  private battleTicks = 0;

  constructor(cfg: MatchConfig) {
    this.cfg = cfg;
    this.rng = createRng(cfg.seed);
    this.firstAttacker = cfg.firstAttacker ?? (this.rng.next() < 0.5 ? 0 : 1);
    this.world = this.newRoundWorld(null);
  }

  // ------------------------------------------------------------ public API (§5.1)

  /** LOBBY → PREP of round 1 (the server calls this once both players are present). */
  start(): void {
    if (this.phase !== 'LOBBY') return;
    this.enterPhase('PREP');
  }

  sideOf(p: PlayerIdx): Side {
    return this.world.sideOf[p];
  }

  attacker(): PlayerIdx {
    return attackerOfRound(this.firstAttacker, this.round);
  }

  applyCommand(player: PlayerIdx, cmd: Command): CommandResult {
    if (player !== 0 && player !== 1) return reject('player');
    if (typeof cmd !== 'object' || cmd === null || typeof cmd.t !== 'string') {
      return reject('invalid');
    }
    const rule = COMMAND_RULES[cmd.t];
    if (!rule) return reject('unknown');
    if (!rule.phases.includes(this.phase)) return reject('phase');
    const side = this.sideOf(player);
    if (rule.side !== 'both' && rule.side !== side) return reject('side');
    const waveCmd =
      WAVE_COMMANDS.has(cmd.t) ||
      (cmd.t === 'wheel' && String(cmd.option).startsWith('sendTemplate'));
    if (waveCmd && !this.applyingBot && !this.cfg.humanWaves) {
      return reject('bot_only');
    }
    try {
      return META.has(cmd.t)
        ? this.applyMeta(player, cmd)
        : applyWorldCommand(this.world, player, side, cmd);
    } catch {
      // Malformed payloads from the network must never break the match.
      return reject('invalid');
    }
  }

  /**
   * Hero inputs (TECH_PLAN §7.1): queued and applied in order at 60 Hz by the hero update while
   * the player is in hero mode (at most 6 per batch).
   */
  applyHeroInputs(player: PlayerIdx, inputs: readonly HeroInput[]): void {
    if (player !== 0 && player !== 1) return;
    queueHeroInputs(this.world, player, inputs);
  }

  /** Last processed hero input seq of a player (snapshot `heroAck`). */
  heroAck(player: PlayerIdx): number {
    return this.world.heroes.slots[player].ack;
  }

  /** Spawns the picked heroes if they are not in the world yet (BATTLE start). */
  spawnHeroes(): void {
    spawnHeroes(this.world, this.heroPick);
  }

  /** Advances one 50 ms tick. */
  step(): void {
    if (this.phase === 'LOBBY' || this.phase === 'MATCH_END') return;
    const w = this.world;
    if (w.tick % 2 === 0) this.runBots();
    switch (this.phase) {
      case 'PREP':
      case 'COUNTDOWN':
        stepIdle(w);
        break;
      case 'BATTLE':
      case 'OVERTIME':
        stepWorld(w);
        this.battleTicks++;
        break;
      default:
        w.tick++;
    }
    this.collectEvents();
    // A bot command may have ended the match before the world stepped.
    if ((this.phase as Phase) === 'MATCH_END') return;
    if ((this.phase === 'BATTLE' || this.phase === 'OVERTIME') && w.coreDestroyed) {
      this.endRound(this.attacker(), 'core');
      return;
    }
    this.phaseTicksLeft--;
    if (this.phaseTicksLeft <= 0) this.onPhaseTimeout();
  }

  viewFor(player: PlayerIdx): PlayerView {
    const w = this.world;
    const side = this.sideOf(player);
    const enemy = otherPlayer(player);
    const reveal = this.phase !== 'PREP' && this.phase !== 'LOBBY';
    const tv = tunnelViewFor(w, side);
    const att = side === 'ATT';
    return {
      tick: w.tick,
      phase: this.phase,
      phaseTimeLeft: Math.max(0, this.phaseTicksLeft) * TICK_DT,
      round: this.round,
      score: [this.score[0], this.score[1]],
      you: player,
      side,
      sides: { 0: w.sideOf[0], 1: w.sideOf[1] },
      gold: w.economy[side].gold,
      income: incomeOf(w, side),
      spentFraction: spentFraction(w, side),
      enemySpentQuarter: spentQuarter(w, otherSide(side)),
      ready: [this.ready[0], this.ready[1]],
      heroPicks: { own: this.heroPick[player], enemy: reveal ? this.heroPick[enemy] : null },
      ownHero: ownHeroView(w, player),
      overtimeUsed: this.overtimeUsed,
      entities: visibleEntitiesFor(w, side),
      fog: w.vis.vis[side].slice(),
      fogDim: w.vis.dim,
      banners: att ? [] : bannersFor(w),
      tunnel: tv
        ? { head: tv.head, open: tv.open, path: side === 'ATT' ? tv.path : undefined }
        : null,
      waves: att
        ? w.waves.list
            .filter((wv) => !wv.done)
            .map((wv) => ({
              id: wv.id,
              route: wv.route,
              unitIds: waveUnits(w, wv).map((u) => u.id),
              paused: wv.pausedUntil > w.tick,
            }))
        : [],
      templates: w.waves.templates[player].map((t) => (t ? structuredCloneTemplate(t) : null)),
      abilities: att
        ? {
            loadout: loadoutOf(w).slice(),
            readyIn: {
              fireRain: Math.max(0, w.abilities.readyTick.fireRain - w.tick) * TICK_DT,
              freezeWall: Math.max(0, w.abilities.readyTick.freezeWall - w.tick) * TICK_DT,
              summonTroll: Math.max(0, w.abilities.readyTick.summonTroll - w.tick) * TICK_DT,
            },
          }
        : null,
      waveCooldown: att
        ? Math.max(0, w.waves.lastSendTick + secondsToTicks(GLOBAL.waveSendCooldown) - w.tick) *
          TICK_DT
        : 0,
      queue: w.queue.items
        .filter((q) => q.side === side)
        .map((q) => ({
          buildingId: q.buildingId,
          unitType: q.unitType,
          progress: produceProgress(w, q),
        })),
      tech: finishedBuildingTypes(w, side),
    };
  }

  drainEvents(): SimEvent[] {
    this.collectEvents();
    const out = this.events;
    this.events = [];
    return out;
  }

  // ------------------------------------------------------------ disconnect hooks (§5.12)

  /** Hands a player slot to a bot (autopilot / bot match) or back to the human (`null`). */
  setControlledByBot(player: PlayerIdx, difficulty: BotDifficulty | null): void {
    this.botDifficulty[player] = difficulty;
    this.bots[player] =
      difficulty && this.cfg.botFactory ? this.cfg.botFactory(player, difficulty) : null;
  }

  controlledByBot(player: PlayerIdx): BotDifficulty | null {
    return this.botDifficulty[player];
  }

  /** The player lost by disconnect (not back within the grace period). */
  forfeit(player: PlayerIdx): void {
    this.endMatch(otherPlayer(player), 'disconnect');
  }

  /** Both players disconnected: no winner. */
  abort(): void {
    this.endMatch(null, 'aborted');
  }

  // ------------------------------------------------------------ internals

  private applyMeta(player: PlayerIdx, cmd: Command): CommandResult {
    switch (cmd.t) {
      case 'pickHero':
        if (!HERO_CLASSES.includes(cmd.heroClass)) return reject('class');
        // One hero per side at a time: recruited at the hero building (2026-12-09), 500 g.
        if (this.heroPick[player] !== null) return reject('already');
        if (
          this.world.techLocks &&
          !hasFinished(this.world, this.sideOf(player), HERO.altar[this.sideOf(player)])
        )
          return reject('building');
        if (!spend(this.world, this.sideOf(player), HERO.cost)) return reject('gold');
        this.heroPick[player] = cmd.heroClass;
        // Bought during the fight: the hero appears at once (in PREP it appears at BATTLE start).
        if (this.phase !== 'PREP') spawnHero(this.world, player, cmd.heroClass);
        return { ok: true };
      case 'ready':
        this.ready[player] = true;
        if (this.ready[0] && this.ready[1]) this.enterPhase('COUNTDOWN');
        return { ok: true };
      case 'heroMode':
        return setHeroMode(this.world, player, cmd.on === true);
      case 'surrenderRound':
        this.endRound(otherPlayer(player), 'surrender');
        return { ok: true };
      case 'surrenderMatch':
        if (this.round < 2) return reject('round');
        this.endMatch(otherPlayer(player), 'surrender');
        return { ok: true };
      default:
        return reject('unknown');
    }
  }

  private runBots(): void {
    for (const p of [0, 1] as const) {
      const bot = this.bots[p];
      if (!bot) continue;
      const out = bot.update(this.viewFor(p), this.world.tick);
      for (const c of out.commands) {
        this.applyingBot = true;
        let res: CommandResult;
        try {
          res = this.applyCommand(p, c);
        } finally {
          this.applyingBot = false;
        }
        bot.onResult?.(c, res);
      }
      if (out.heroInputs.length > 0) this.applyHeroInputs(p, out.heroInputs);
    }
  }

  private newRoundWorld(prev: World | null): World {
    const att = attackerOfRound(this.firstAttacker, this.round);
    const sideOf: Record<PlayerIdx, Side> =
      att === 0 ? { 0: 'ATT', 1: 'DEF' } : { 0: 'DEF', 1: 'ATT' };
    return createWorld({
      seed: Math.floor(this.rng.next() * 0x100000000),
      mapId: this.cfg.mapId,
      mapDoc: this.cfg.mapDoc,
      clock: this.cfg.clock,
      ids: prev?.ids,
      startTick: prev?.tick ?? 0,
      phase: this.phase,
      sideOf,
      templates: prev?.waves.templates,
      techLocks: this.cfg.techLocks,
    });
  }

  private enterPhase(phase: Phase): void {
    this.phase = phase;
    this.world.phase = phase;
    this.phaseTicksLeft = secondsToTicks(
      this.cfg.phaseSeconds?.[phase] ?? PHASE_SECONDS[phase] ?? 0,
    );
    if (phase === 'PREP') {
      this.ready = [false, false];
      this.heroPick = [null, null];
      this.overtimeUsed = false;
      this.breachBonusUsed = false;
      this.roundCoreDamage = 0;
      this.roundKills = [0, 0];
      this.roundStats = [newRoundStats(), newRoundStats()];
      this.heroIds.clear();
      this.battleTicks = 0;
    } else if (phase === 'BATTLE') {
      this.spawnHeroes();
    } else if (phase === 'COUNTDOWN') {
      // Hero picks are revealed; a player who bought no hero plays without one.
    }
    this.events.push({ t: 'phase', phase, round: this.round });
  }

  private onPhaseTimeout(): void {
    switch (this.phase) {
      case 'PREP':
        this.enterPhase('COUNTDOWN');
        break;
      case 'COUNTDOWN':
        this.enterPhase('BATTLE');
        break;
      case 'BATTLE': {
        const core = getCore(this.world);
        if (!this.overtimeUsed && core.hp < GLOBAL.overtimeCoreThreshold * core.maxHp) {
          this.overtimeUsed = true;
          this.enterPhase('OVERTIME');
        } else {
          this.endRound(otherPlayer(this.attacker()), 'time');
        }
        break;
      }
      case 'OVERTIME':
        this.endRound(otherPlayer(this.attacker()), 'time');
        break;
      case 'ROUND_END':
        this.afterRoundEnd();
        break;
      default:
        break;
    }
  }

  private endRound(winner: PlayerIdx, reason: RoundEndReason): void {
    if (this.phase === 'ROUND_END' || this.phase === 'MATCH_END') return;
    const attacker = this.attacker();
    this.score[winner]++;
    this.coreDamage[attacker] += this.roundCoreDamage;
    this.rounds.push({
      round: this.round,
      attacker,
      winner,
      reason,
      coreDamage: this.roundCoreDamage,
      battleTicks: this.battleTicks,
      overtime: this.overtimeUsed,
      kills: [this.roundKills[0], this.roundKills[1]],
      stats: [{ ...this.roundStats[0] }, { ...this.roundStats[1] }],
    });
    this.events.push({ t: 'round_end', round: this.round, winner, reason });
    this.enterPhase('ROUND_END');
  }

  private afterRoundEnd(): void {
    if (isMatchOver(this.score, this.rounds.length)) {
      const d = decideMatchWinner(this.score, this.coreDamage);
      this.endMatch(d.winner, d.reason);
      return;
    }
    this.round++;
    // Between rounds everything but the map is removed and economies reset: a fresh world.
    this.world = this.newRoundWorld(this.world);
    this.enterPhase('PREP');
    // Hero persistence: the last class stays preselected.
  }

  private endMatch(winner: PlayerIdx | null, reason: MatchEndReason): void {
    if (this.result) return;
    this.result = {
      winner,
      reason,
      score: [this.score[0], this.score[1]],
      rounds: this.rounds.slice(),
      coreDamage: [this.coreDamage[0], this.coreDamage[1]],
    };
    this.phase = 'MATCH_END';
    this.world.phase = 'MATCH_END';
    this.phaseTicksLeft = 0;
    this.events.push({ t: 'phase', phase: 'MATCH_END', round: this.round });
    this.events.push({ t: 'match_end', winner, reason });
  }

  /** First outer wall segment / main gate destroyed in BATTLE: +3 min, once per round. */
  private onBreach(id: EntityId): void {
    if (this.breachBonusUsed || this.phase !== 'BATTLE') return;
    const s = this.world.entities.get(id);
    if (!s || s.kind !== 'Structure' || !BREACH_BONUS_TYPES.has(s.type)) return;
    if (s.type !== 'map_gate' && !s.wallWalk) return;
    this.breachBonusUsed = true;
    this.phaseTicksLeft += secondsToTicks(GLOBAL.breachBonusSeconds);
    this.events.push({ t: 'battle_extended', seconds: GLOBAL.breachBonusSeconds });
  }

  private collectEvents(): void {
    const w = this.world;
    const evs = drainEvents(w);
    if (evs.length === 0) return;
    const att = this.attacker();
    for (const ev of evs) {
      if (ev.t === 'damage' && ev.id === w.coreId) this.roundCoreDamage += ev.amount;
      else if (ev.t === 'death' && ev.killerSide) {
        const killer = ev.killerSide === 'ATT' ? att : otherPlayer(att);
        this.roundKills[killer]++;
        if (this.heroIds.has(ev.id)) this.roundStats[killer].heroKills++;
        if (ev.structure && WALL_TYPES.has(ev.structure)) this.roundStats[killer].wallsDestroyed++;
      } else if (ev.t === 'hero_spawn') this.heroIds.add(ev.id);
      else if (ev.t === 'wave_repelled') this.roundStats[otherPlayer(att)].wavesRepelled++;
      else if (ev.t === 'breach') this.onBreach(ev.id);
      else if (ev.t === 'charge_planted') this.roundStats[att].chargesPlanted++;
      else if (ev.t === 'tunnel_open') this.roundStats[att].tunnelsOpened++;
      this.events.push(ev);
    }
  }
}

function structuredCloneTemplate(
  t: NonNullable<PlayerView['templates'][number]>,
): NonNullable<PlayerView['templates'][number]> {
  return {
    units: { ...t.units },
    route: t.route,
    target: typeof t.target === 'object' ? { ...t.target } : t.target,
  };
}

/**
 * PREP / COUNTDOWN tick: nothing fights or earns; placements still update the nav and fog.
 */
function stepIdle(world: World): void {
  processQueues(world);
  updateNav(world);
  world.units = collectUnits(world);
  world.grid.rebuild(world.units);
  updateVisibility(world);
  cleanupDead(world);
  world.tick++;
}

export function createMatch(cfg: MatchConfig): Match {
  return new Match(cfg);
}
