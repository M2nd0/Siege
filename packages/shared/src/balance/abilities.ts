/** Attacker fantasy abilities (TECH_PLAN §5.6, §6.5, §18.1). */
export const ABILITY_IDS = ['fireRain', 'freezeWall', 'summonTroll'] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];

export const ABILITIES = {
  /** Loadout size and the default loadout when ATT picks none. */
  loadoutSize: 2,
  defaultLoadout: ['fireRain', 'summonTroll'] as readonly AbilityId[],
  fireRain: {
    cost: 350,
    cooldown: 60,
    telegraph: 3,
    duration: 4,
    radius: 8,
    unitDps: 40,
    structureDps: 20,
  },
  freezeWall: {
    cost: 250,
    cooldown: 45,
    /** Segments within this distance of the target also count (m). */
    radius: 6,
    duration: 8,
    /** Extra damage taken (+100 %). */
    vulnerable: 1.0,
    defStun: 3,
    towerDisable: 8,
  },
  summonTroll: { cost: 450, cooldown: 90 },
} as const;
