import type { AbilityId } from './abilities';
import type { AttUnitType, DefGuardType, HeroClass } from '../entityTypes';
import type { RouteId } from '../maps/types';

/** Bot AI (TECH_PLAN §12). Layout cell lists live in `sim/src/bot/layouts.ts`. */
export type BotLevel = 'easy' | 'medium' | 'hard';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'medium', 'hard'];

/** A wave preset: composition and route (saved as a template). */
export interface BotWavePreset {
  units: Partial<Record<AttUnitType, number>>;
  route: RouteId;
}

export interface BotLevelParams {
  /** Commander decisions use the view from this many seconds ago (§12.2). */
  reactionDelay: number;
  maxCommandsPerSecond: number;
  /** ATT routes the bot may use. */
  attRoutes: readonly RouteId[];
  /** ATT: wave presets (template slots 0..n-1). */
  attPresets: readonly BotWavePreset[];
  /** ATT: presets picked by observed defenses (Hard). */
  adaptive: boolean;
  /** ATT: stage a mass army in battle and launch it at once (Hard, `BOT.mass`). */
  mass: boolean;
  /** ATT commander micro: focus enemy heroes near own units, re-send idle units (Hard). */
  micro: boolean;
  /** ATT abilities: never / fireRain only / both loadout abilities timed with waves. */
  abilities: 'none' | 'fireRain' | 'both';
  loadout: readonly [AbilityId, AbilityId];
  /** Fire Rain needs at least this many visible enemies in its radius. */
  fireRainMinEnemies: number;
  /** DEF layout (A/B/C). */
  layout: 'A' | 'B' | 'C';
  /** DEF: places traps on the routes of the last waves. */
  trapReaction: boolean;
  /** DEF: builds extra towers on the observed routes, rebuilds breaches. */
  adaptRoutes: boolean;
  /** DEF guards bought in PREP (count by type). */
  guards: Partial<Record<DefGuardType, number>>;
  /** DEF: keeps buying guards in battle. */
  battleGuards: boolean;
  /** DEF: gold kept back for repairs in PREP. */
  repairReserve: number;
  /** DEF: repair walls below this HP fraction (null = no repairs). */
  wallRepairBelow: number | null;
  /** DEF: repair the core after this many seconds without core damage (null = never). */
  coreRepairQuiet: number | null;
  /** Hero: player-controlled in fights (hero mode, ×1.15) or AI only (×0.6). */
  heroPilot: boolean;
  heroUltimate: boolean;
  heroTarget: 'nearestFight' | 'mostAllies' | 'objective';
  /** Preferred classes (null = random). */
  heroPrefs: { ATT: readonly HeroClass[]; DEF: readonly HeroClass[] } | null;
  /** Ready 10 s before PREP ends (Easy) or once done (Medium/Hard). */
  readyWhenDone: boolean;
}

const STANDARD: BotWavePreset = { units: { swordsman: 6, archer: 2 }, route: 'R1' };

export const BOT = {
  /** Bots run every this many ticks (§12.1). */
  thinkEveryTicks: 2,
  /** After this many rejected commands in a row the bot sends nothing for `invalidBackoff` s. */
  invalidInARow: 2,
  invalidBackoff: 5,
  /** ATT spends this fraction of its budget on starting forces in PREP (§12.2). */
  prepSpendFraction: 0.9,
  /** First wave goes out this many seconds after BATTLE starts. */
  firstWaveDelay: 2,
  /** Easy sends `ready` this many seconds before PREP ends. */
  readyBeforeEnd: 10,
  /** Medium/Hard: chance of a random hero class instead of the preference. */
  heroRandomChance: 0.3,
  /** Fire Rain cluster radius used by the bot (= the ability radius). */
  fireRainRadius: 8,
  /** Hard: own units within this of the cluster count as "timed with a wave" (m). */
  abilityWaveRadius: 30,
  /** Hard: summon the troll within this many seconds after a wave was sent. */
  trollAfterWave: 6,
  /** Hard adaptive: this many revealed towers → catapult waves. */
  catapultTowerCount: 3,
  /** Micro: an enemy hero within this of at least `microMinUnits` own units is focused (m). */
  microRadius: 18,
  microMinUnits: 3,
  /** Micro: at most this many units per focus order; one order per target every n s. */
  microMaxUnits: 24,
  microEvery: 3,
  /** Units idle beyond this x (outside the deploy zone) are sent back at the castle. */
  idleSendBelowX: 220,
  /**
   * Hard tunnel mass (composition: preset 0; a single sapper keeps the dig slow so that
   * later waves catch up). The staged PREP units are the digging wave (sent at BATTLE + 2 s);
   * the next waves gather at the staging point before the tunnel entrance and leave once
   * `waveUnits` are staged or at `launchAt[i]` seconds into the battle; none after `lastLaunch`.
   */
  mass: {
    staging: { x: 158, z: 225 },
    stagingRadius: 16,
    waveUnits: 22,
    launchAt: [95, 110],
    lastLaunch: 115,
    /** Template slot of the cheap R2 ladder feint sent while the tunnel is dug. */
    feintSlot: 3,
    buyBatch: 4,
  },
  /** Hard: tunnel follow-ups only while at least this much battle time is left (s). */
  tunnelMinTimeLeft: 75,
  /** Hard: preset slots of the waves after the tunnel mass (repeating). */
  hardPlan: [1, 2, 1, 2],
  /** DEF: guards are bought in battle once gold reaches this (beyond the repair reserve). */
  battleGuardGold: 120,
  /** DEF: rebuild needs no ATT unit within this (m) as seen by the bot. */
  rebuildClearRadius: 6,
  /** DEF: an order is re-issued to guards at most every this many seconds. */
  guardOrderEvery: 6,
  /** Hero commander-order refresh (s) and the target move that forces a new order (m). */
  heroOrderEvery: 4,
  heroRetargetDist: 8,
  /** Easy hero ("nearest fight") stays with a fight while enemies are this close to it (m). */
  fightCommitRadius: 15,
  /** Hard ATT hero waits here (outside gate-tower range) while the main gate stands. */
  lurePoint: { x: 172, z: 128 },
  /** Hero AI retreats itself below this HP fraction (§7.3); the pilot hands over. */
  heroLowHp: 0.3,
  /** Hero pilot (hero mode). */
  pilot: {
    /** Enter hero mode when a target is within this (m). */
    enterRange: 12,
    /** Leave hero mode when nothing is within this for `idleSeconds`. */
    exitRange: 25,
    idleSeconds: 2,
    /** Stuck: moved less than this (m) over `stuckSeconds` while walking. */
    stuckDist: 0.5,
    stuckSeconds: 1.5,
    /** After leaving because stuck, hero mode is not re-entered for this long (s). */
    stuckCooldown: 6,
    /** Archer bow hold before release (s). */
    bowHold: 0.8,
    /** Ultimate: clusters of at least this many enemies (Archer, Mage). */
    ultMinEnemies: 4,
    /** Knight Charge at a gate within this (m). */
    chargeRange: 10,
  },
  levels: {
    easy: {
      reactionDelay: 3,
      maxCommandsPerSecond: 1,
      attRoutes: ['R1'],
      attPresets: [STANDARD],
      adaptive: false,
      micro: false,
      mass: false,
      abilities: 'none',
      loadout: ['fireRain', 'summonTroll'],
      fireRainMinEnemies: 8,
      layout: 'A',
      trapReaction: false,
      adaptRoutes: false,
      guards: { footman: 4, crossbowman: 2 },
      battleGuards: false,
      repairReserve: 0,
      wallRepairBelow: null,
      coreRepairQuiet: null,
      heroPilot: false,
      heroUltimate: false,
      heroTarget: 'nearestFight',
      heroPrefs: null,
      readyWhenDone: false,
    },
    medium: {
      reactionDelay: 1.5,
      maxCommandsPerSecond: 2,
      attRoutes: ['R1', 'R2'],
      attPresets: [
        STANDARD,
        { units: { ram: 1, shieldbearer: 3, swordsman: 4 }, route: 'R1' },
        { units: { ladderBearer: 3, swordsman: 6, archer: 2 }, route: 'R2' },
      ],
      adaptive: false,
      micro: false,
      mass: false,
      abilities: 'fireRain',
      loadout: ['fireRain', 'summonTroll'],
      fireRainMinEnemies: 8,
      layout: 'B',
      trapReaction: true,
      adaptRoutes: false,
      guards: { footman: 4, crossbowman: 2 },
      battleGuards: true,
      repairReserve: 100,
      wallRepairBelow: 0.4,
      coreRepairQuiet: null,
      heroPilot: true,
      heroUltimate: false,
      heroTarget: 'mostAllies',
      heroPrefs: { ATT: ['knight', 'thief'], DEF: ['archer', 'mage'] },
      readyWhenDone: true,
    },
    hard: {
      reactionDelay: 0.5,
      maxCommandsPerSecond: 4,
      attRoutes: ['R1', 'R2', 'R3'],
      attPresets: [
        // 0 tunnel wave (the mass, one sapper: slow dig), 1 infantry push, 2 ram push,
        // 3 R2 ladder feint, 4 catapult push
        { units: { sapper: 1, swordsman: 18, shieldbearer: 4 }, route: 'R3' },
        { units: { shieldbearer: 4, swordsman: 8, archer: 2 }, route: 'R1' },
        { units: { ram: 2, shieldbearer: 4, swordsman: 6 }, route: 'R1' },
        { units: { ladderBearer: 1, swordsman: 4 }, route: 'R2' },
        { units: { catapult: 1, shieldbearer: 3, swordsman: 6 }, route: 'R1' },
      ],
      adaptive: true,
      micro: true,
      mass: true,
      abilities: 'both',
      loadout: ['fireRain', 'summonTroll'],
      fireRainMinEnemies: 5,
      layout: 'C',
      trapReaction: true,
      adaptRoutes: true,
      guards: { footman: 4, crossbowman: 2 },
      battleGuards: true,
      repairReserve: 150,
      wallRepairBelow: 0.6,
      coreRepairQuiet: 3,
      heroPilot: true,
      heroUltimate: true,
      heroTarget: 'objective',
      heroPrefs: { ATT: ['knight', 'thief'], DEF: ['archer', 'mage'] },
      readyWhenDone: true,
    },
  } satisfies Record<BotLevel, BotLevelParams>,
} as const;
