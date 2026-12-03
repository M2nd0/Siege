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

/** An ATT plan (TECH_PLAN §12.2): a first wave (PREP units, sent at BATTLE + 2 s), the main
 * army gathered at a staging point and launched to arrive with the first wave, a feint on
 * another route and reinforcements on the main route. */
export type BotPlanId = 'gate' | 'ladder' | 'tunnel';
export interface BotPlan {
  /** Main route of the army. */
  route: RouteId;
  /** First wave: bought in PREP, sent at BATTLE + 2 s on its route (main push or diversion). */
  first: { route: RouteId; units: Partial<Record<AttUnitType, number>> };
  /** Army core bought in PREP with the rest of the starting budget; it gathers at staging. */
  prepArmy: Partial<Record<AttUnitType, number>>;
  /** Army composition (including `prepArmy`) gathered at the staging point. */
  /** No army units are bought later than this many seconds before `launchAt` (walk time). */
  buyUntilBeforeLaunch: number;
  army: Partial<Record<AttUnitType, number>>;
  /** Launch once this fraction of the army is staged (or at `launchAt`). */
  launchFraction: number;
  staging: { x: number; z: number };
  /** Launch the army at this many seconds into the battle (earlier once it is complete)… */
  launchAt: number;
  /** …or (if > 0) once a first-wave unit is this far past the staging point along R1 (m). */
  launchWithFirst?: number;
  feint: { route: RouteId; units: Partial<Record<AttUnitType, number>>; at: number } | null;
  /** Hard loadout for this plan (two of the three abilities, §18.1). */
  loadout: readonly [AbilityId, AbilityId];
  /** Reinforcement group sent on `reinforceRoute` after the launch. */
  reinforce: Partial<Record<AttUnitType, number>>;
  reinforceRoute: RouteId;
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
  /** ATT plans and their weights (empty = preset waves only, Easy). */
  plans: Partial<Record<BotPlanId, number>>;
  /** ATT: send the plan's feint. */
  feints: boolean;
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
  /** ATT: reaction to DEF units at the camp (v1.1 §7): nothing / idle units nearby go back /
   * plus the hero. */
  raidResponse: 'none' | 'units' | 'units+hero';
  /** DEF: sends the hero on rare raids against a revealed forward Lumber Camp (v1.1 §7). */
  raids: boolean;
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
  /** Plans: PREP gold beyond this buys another round of starting forces before readying. */
  prepTopUpGold: 100,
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
  /** Hard: Freeze Wall on a wall / gate with this many own units (or a ram) within 6 m and
   * more than this HP fraction left. */
  freezeMinUnits: 4,
  freezeMinHp: 0.3,
  /** Hard: Summon Troll only with this much gold to spare beyond its cost. */
  trollSpareGold: 200,
  /** Micro: melee units within this of an intact gate on their way attack it (m). */
  gateAssaultRange: 14,
  /** …inside the outer wall (keep walls / inner gate) and for rams (m). */
  courtAssaultRange: 32,
  /** Breach target score: HP + this × distance from the group (m). */
  breachDistWeight: 40,
  /** …plus this for wall segments (gates are preferred). */
  breachWallPenalty: 1000,
  /** …minus this per own unit in reach. */
  breachUnitWeight: 100,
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
  /** Micro: a unit ordered at a structure is not re-ordered at it for this long (s). */
  orderMemory: 10,
  /** Units idle beyond this x (outside the deploy zone) are sent back at the castle. */
  idleSendBelowX: 220,
  /** Idle units this close (m) to the end of their route are not sent again (U2-6). */
  idleSendArrived: 6,
  /** Seconds before a unit that was launched on a route is launched again (U2-6). */
  resendAfter: 20,
  /** Tunnel plan: an R3 wave leaves the staging point once this many are staged (or at the
   * plan's launch time), at most `waves` of them, none after `lastLaunch` s; R1/R2 armies may
   * still launch `launchGrace` s after their launch time. */
  mass: {
    waveUnits: 22,
    waves: 2,
    lastLaunch: 115,
    launchGrace: 15,
  },
  /** ATT plans (§12.2): army staging, launch timing, feints, reinforcements. */
  plans: {
    gate: {
      route: 'R1',
      first: { route: 'R1', units: { ram: 2, shieldbearer: 2 } },
      prepArmy: { swordsman: 1 },
      army: { ram: 2, shieldbearer: 4, swordsman: 14, archer: 4 },
      launchFraction: 0.9,
      buyUntilBeforeLaunch: 0,
      staging: { x: 186, z: 128 },
      launchAt: 70,
      feint: null,
      reinforce: { swordsman: 6, shieldbearer: 2 },
      reinforceRoute: 'R1',
      loadout: ['freezeWall', 'summonTroll'],
    },
    ladder: {
      route: 'R1',
      first: { route: 'R1', units: { ram: 2, shieldbearer: 2 } },
      prepArmy: { swordsman: 4 },
      army: { shieldbearer: 4, swordsman: 16, archer: 4 },
      launchFraction: 0.9,
      buyUntilBeforeLaunch: 0,
      staging: { x: 186, z: 128 },
      launchWithFirst: 14,
      launchAt: 45,
      feint: { route: 'R2', units: { ladderBearer: 1, swordsman: 2 }, at: 60 },
      reinforce: { swordsman: 6, shieldbearer: 2 },
      reinforceRoute: 'R1',
      loadout: ['freezeWall', 'fireRain'],
    },
    tunnel: {
      route: 'R3',
      first: { route: 'R3', units: { sapper: 1, swordsman: 18, shieldbearer: 4 } },
      prepArmy: {},
      army: { sapper: 2, shieldbearer: 6, swordsman: 30 },
      launchFraction: 0.8,
      buyUntilBeforeLaunch: 25,
      staging: { x: 158, z: 225 },
      launchAt: 95,
      feint: { route: 'R1', units: { ram: 1, shieldbearer: 3 }, at: 75 },
      reinforce: { swordsman: 6, shieldbearer: 2 },
      reinforceRoute: 'R1',
      loadout: ['fireRain', 'summonTroll'],
    },
  } satisfies Record<BotPlanId, BotPlan>,
  /** Plans: units gather while within this of the staging point (m); reinforcement group size;
   * no reinforcements are bought in the last n seconds; extra swordsmen when a ballista is seen. */
  stagingRadius: 16,
  reinforceMin: 6,
  /** Plans: the army launches with at least this many staged (or after `mass.launchGrace`). */
  launchMin: 14,
  reinforceLastSeconds: 40,
  /** Tunnel plan: the R1 feint leaves when the dig head is this many seconds from the exit. */
  tunnelFeintLead: 65,
  /** Feint units are bought this many seconds before the feint goes out. */
  feintBuyLead: 30,
  /** A feint waits this long past its time for a unit type whose building is not finished. */
  feintWaitTech: 60,
  ballistaExtraInfantry: 6,
  /** Micro: archers within this of a visible enemy hero focus it (m). */
  archerFocusRange: 26,
  /** Micro: catapults attack revealed towers within this (m), else the nearest intact gate
   * within this (m; the catapult walks into its 45 m range from the bridge). */
  catapultTowerRange: 50,
  catapultGateRange: 90,
  /** Raids (v1.1 §7). ATT response: DEF units within `radius` of an own camp building count
   * as raiders; idle units within `pullRadius` of them go back (checked every `every` s).
   * DEF Hard raids: from `minElapsed` s of BATTLE, checked every `checkEvery` s with this
   * `chance`, at most one per round, only while no ATT unit is within `awayRadius` of the
   * target nor within `homeRadius` of the main gate; aborted after `maxSeconds` or when the
   * hero is below `abortHp`. */
  raid: {
    radius: 26,
    pullRadius: 90,
    every: 4,
    minElapsed: 150,
    checkEvery: 5,
    chance: 0.01,
    awayRadius: 45,
    homeRadius: 70,
    maxSeconds: 70,
    abortHp: 0.5,
  },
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
      plans: {},
      feints: false,
      micro: false,
      abilities: 'none',
      loadout: ['fireRain', 'summonTroll'],
      fireRainMinEnemies: 8,
      layout: 'A',
      trapReaction: false,
      adaptRoutes: false,
      guards: {},
      battleGuards: false,
      repairReserve: 0,
      wallRepairBelow: null,
      coreRepairQuiet: null,
      heroPilot: false,
      heroUltimate: false,
      heroTarget: 'nearestFight',
      heroPrefs: null,
      readyWhenDone: false,
      raidResponse: 'none',
      raids: false,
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
      plans: { gate: 2, ladder: 1 },
      feints: true,
      micro: true,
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
      raidResponse: 'units',
      raids: false,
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
      plans: { gate: 1, ladder: 1, tunnel: 2 },
      feints: true,
      micro: true,
      abilities: 'both',
      loadout: ['fireRain', 'summonTroll'],
      fireRainMinEnemies: 5,
      layout: 'C',
      trapReaction: true,
      adaptRoutes: true,
      guards: { footman: 2, crossbowman: 2 },
      battleGuards: true,
      repairReserve: 150,
      wallRepairBelow: 0.6,
      coreRepairQuiet: 3,
      heroPilot: true,
      heroUltimate: true,
      heroTarget: 'objective',
      heroPrefs: { ATT: ['knight', 'thief'], DEF: ['archer', 'mage'] },
      readyWhenDone: true,
      raidResponse: 'units+hero',
      raids: true,
    },
  } satisfies Record<BotLevel, BotLevelParams>,
} as const;
