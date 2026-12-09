import type { BotLevel, BotPlanId, BuildingType } from '@siege/shared';

/**
 * Bot build orders (v1.1 §7, C3-1): economy and production buildings per difficulty, as data.
 * A step is placed once `at` seconds of BATTLE have passed (`at <= 0`: already in PREP, where
 * buildings are instant) and the bot can pay it; steps run strictly in list order. Where a
 * building goes is chosen by the builder (`builder.ts`) near `near` (default: the zone's middle).
 */
export interface BuildStep {
  type: BuildingType;
  /** Seconds into BATTLE before this step is due (<= 0: PREP). */
  at: number;
  near?: { x: number; z: number };
}

const s = (type: BuildingType, at = 0, near?: { x: number; z: number }): BuildStep => ({
  type,
  at,
  near,
});

/** ATT orders per level and plan (Easy has no plans: 'preset'). */
export type AttOrderKey = BotPlanId | 'preset';

// Hard economy opener: two Supply Camps in PREP (600 g minus the 300 g hero; no income in PREP),
// the Armory and a third camp as soon as the gold is there.
const HARD_OPEN = [s('supplyCamp'), s('supplyCamp'), s('armory'), s('supplyCamp', 5)] as const;

export const ATT_ORDERS: Record<BotLevel, Partial<Record<AttOrderKey, readonly BuildStep[]>>> = {
  // Easy: two Supply Camps, slowly; tech stops at the Siege Workshop.
  easy: {
    preset: [s('supplyCamp', 20), s('armory', 70), s('supplyCamp', 110), s('siegeWorkshop', 170)],
  },
  // Medium: ~70 % of the limits (4 Supply Camps, 3 Lumber Camps), tech incl. Great Workshop.
  medium: {
    gate: [
      s('supplyCamp'),
      s('armory'),
      s('supplyCamp', 10),
      s('siegeWorkshop', 25),
      s('supplyCamp', 60),
      s('lumberCamp', 80),
      s('archeryRange', 110),
      s('supplyCamp', 140),
      s('lumberCamp', 170),
      s('sappersLodge', 200),
      s('lumberCamp', 230),
      s('greatWorkshop', 270),
      s('championTent', 300),
    ],
    ladder: [
      s('supplyCamp'),
      s('armory'),
      s('supplyCamp', 10),
      s('siegeWorkshop', 30),
      s('supplyCamp', 60),
      s('lumberCamp', 80),
      s('archeryRange', 110),
      s('supplyCamp', 140),
      s('lumberCamp', 170),
      s('sappersLodge', 200),
      s('lumberCamp', 230),
      s('greatWorkshop', 270),
      s('championTent', 300),
    ],
  },
  // Hard: up to the limits, tech follows the plan (the Shrine and the Great Workshop last).
  hard: {
    gate: [
      ...HARD_OPEN,
      s('siegeWorkshop', 0),
      s('lumberCamp', 20),
      s('lumberCamp', 40),
      s('supplyCamp', 60),
      s('archeryRange', 80),
      s('lumberCamp', 100),
      s('supplyCamp', 120),
      s('sappersLodge', 140),
      s('lumberCamp', 160),
      s('supplyCamp', 180),
      s('shrine', 220),
      s('greatWorkshop', 260),
      s('championTent', 140),
    ],
    ladder: [
      ...HARD_OPEN,
      s('siegeWorkshop', 0),
      s('lumberCamp', 20),
      s('lumberCamp', 40),
      s('supplyCamp', 60),
      s('archeryRange', 80),
      s('lumberCamp', 100),
      s('supplyCamp', 120),
      s('sappersLodge', 140),
      s('lumberCamp', 160),
      s('supplyCamp', 180),
      s('shrine', 220),
      s('greatWorkshop', 260),
      s('championTent', 140),
    ],
    tunnel: [
      ...HARD_OPEN,
      s('sappersLodge', 0),
      s('lumberCamp', 20),
      s('lumberCamp', 40),
      s('siegeWorkshop', 60),
      s('supplyCamp', 80),
      s('archeryRange', 100),
      s('lumberCamp', 120),
      s('supplyCamp', 140),
      s('shrine', 180),
      s('supplyCamp', 200),
      s('greatWorkshop', 240),
      s('championTent', 150),
    ],
  },
};

/** DEF orders per level. Layout structures (towers, traps) live in `layouts.ts`. */
export const DEF_ORDERS: Record<BotLevel, readonly BuildStep[]> = {
  // Easy: Treasury and Market, then Barracks; no Forge.
  easy: [s('treasury', 15), s('market', 60), s('barracks', 130)],
  medium: [
    s('treasury'),
    s('market', 5),
    s('barracks', 20),
    s('forge', 45),
    s('treasury', 80),
    s('listeningStation', 120),
    s('market', 150),
    s('chapel', 200),
    s('mageTower', 240),
    s('heroHall', 280),
  ],
  hard: [
    s('treasury'),
    s('market'),
    s('forge'),
    s('treasury', 10),
    s('barracks', 25),
    s('market', 40),
    s('listeningStation', 60),
    s('mageTower', 80),
    s('treasury', 100),
    s('market', 120),
    s('chapel', 150),
    s('treasury', 180),
    s('heroHall', 100),
  ],
};
