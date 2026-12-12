/**
 * Cosmetics catalog (TECH_PLAN §13). Cosmetics never change gameplay: `packages/sim` must not
 * import this file (it is not exported from the package index, only from `@siege/shared/catalog`;
 * a test in `packages/sim` checks it). `supabase/migrations/0004_catalog_seed.sql` is generated
 * from this list by `pnpm catalog:seed`; a test asserts the ids match.
 */

export const COSMETIC_SLOTS = [
  'skin_knight',
  'skin_archer',
  'skin_mage',
  'skin_thief',
  'army_color',
  'banner',
  'wall_style',
  'victory_att',
  'victory_def',
  'title',
  'emblem',
] as const;
export type CosmeticSlot = (typeof COSMETIC_SLOTS)[number];

export type Rarity = 'default' | 'common' | 'rare' | 'epic' | 'legendary';

export type UnlockRule =
  { type: 'default' } | { type: 'level'; level: number } | { type: 'league'; league: League };

export const LEAGUES = ['iron', 'bronze', 'silver', 'gold', 'diamond', 'master'] as const;
export type League = (typeof LEAGUES)[number];

export interface Cosmetic {
  id: string;
  /** Equals the equip slot. */
  kind: CosmeticSlot;
  name: string;
  hero: 'knight' | 'archer' | 'mage' | 'thief' | null;
  rarity: Rarity;
  unlock: UnlockRule;
  /** Placeholder look (0xRRGGBB): army colour, skin tint, wall tint, banner colour. */
  color?: number;
}

/** Items in level-reward order: index 0 is granted at level 2, index 1 at level 3, and so on. */
interface Entry {
  id: string;
  kind: CosmeticSlot;
  name: string;
  rarity: Exclude<Rarity, 'default'>;
  color?: number;
  hero?: Cosmetic['hero'];
}

const e = (
  kind: CosmeticSlot,
  id: string,
  name: string,
  rarity: Entry['rarity'],
  color?: number,
  hero?: Cosmetic['hero'],
): Entry => ({ kind, id, name, rarity, color, hero });

/** Non-default items that are earned by levelling, in reward order (54 items → levels 2–55). */
const LEVEL_ITEMS: readonly Entry[] = [
  e('army_color', 'army_color_crimson', 'Crimson', 'common', 0xb3202a),
  e('title', 'title_squire', 'Squire', 'common'),
  e('skin_knight', 'skin_knight_steel', 'Knight – Polished Steel', 'common', 0xc9d1d9, 'knight'),
  e('banner', 'banner_lion', 'Lion', 'common', 0xd9a441),
  e('skin_archer', 'skin_archer_forest', 'Archer – Forest', 'common', 0x3f7a3a, 'archer'),
  e('emblem', 'emblem_rank_1', 'Rank emblem I', 'common', 0x9aa5b1),
  e('wall_style', 'wall_style_sandstone', 'Sandstone', 'common', 0xc8b38a),
  e('skin_mage', 'skin_mage_azure', 'Mage – Azure', 'common', 0x3a6fd8, 'mage'),
  e('title', 'title_sentinel', 'Sentinel', 'common'),
  e('skin_thief', 'skin_thief_shadow', 'Thief – Shadow', 'common', 0x30283a, 'thief'),
  e('army_color', 'army_color_emerald', 'Emerald', 'common', 0x1f9d63),
  e('banner', 'banner_wolf', 'Wolf', 'common', 0x8a97a6),
  e('victory_att', 'victory_att_embers', 'Rising embers', 'rare', 0xff7a2a),
  e('emblem', 'emblem_rank_2', 'Rank emblem II', 'rare', 0x6fb1ff),
  e('title', 'title_vanguard', 'Vanguard', 'rare'),
  e('victory_def', 'victory_def_banners', 'Raised banners', 'rare', 0xffd36b),
  e('skin_knight', 'skin_knight_gilded', 'Knight – Gilded', 'rare', 0xd9a441, 'knight'),
  e('army_color', 'army_color_violet', 'Violet', 'rare', 0x7a3fc2),
  e('banner', 'banner_dragon', 'Dragon', 'rare', 0xc0392b),
  e('skin_archer', 'skin_archer_ranger', 'Archer – Ranger', 'rare', 0x6b5a2c, 'archer'),
  e('wall_style', 'wall_style_basalt', 'Basalt', 'rare', 0x4a4f57),
  e('title', 'title_warden', 'Warden', 'rare'),
  e('emblem', 'emblem_rank_3', 'Rank emblem III', 'rare', 0x6fe0b0),
  e('skin_mage', 'skin_mage_ember', 'Mage – Ember', 'rare', 0xe0561f, 'mage'),
  e('skin_thief', 'skin_thief_crimson', 'Thief – Crimson', 'rare', 0x9c1c2e, 'thief'),
  e('banner', 'banner_raven', 'Raven', 'rare', 0x2c2f3a),
  e('army_color', 'army_color_gold', 'Gold', 'rare', 0xe3b023),
  e('title', 'title_castellan', 'Castellan', 'rare'),
  e('victory_att', 'victory_att_shatter', 'Shattering light', 'epic', 0x9ee7ff),
  e('emblem', 'emblem_rank_4', 'Rank emblem IV', 'epic', 0xc07cff),
  e('wall_style', 'wall_style_marble', 'White marble', 'epic', 0xece8df),
  e('victory_def', 'victory_def_fireworks', 'Fireworks', 'epic', 0xff5ea8),
  e('banner', 'banner_phoenix', 'Phoenix', 'epic', 0xff8a3d),
  e('title', 'title_siegebreaker', 'Siegebreaker', 'epic'),
  e('skin_knight', 'skin_knight_obsidian', 'Knight – Obsidian', 'epic', 0x2a2d36, 'knight'),
  e('army_color', 'army_color_ice', 'Glacier', 'epic', 0x7fd6f2),
  e('skin_archer', 'skin_archer_frost', 'Archer – Frost', 'epic', 0x8fd3ee, 'archer'),
  e('title', 'title_high_marshal', 'High Marshal', 'epic'),
  e('emblem', 'emblem_rank_5', 'Rank emblem V', 'epic', 0xffb347),
  e('victory_att', 'victory_att_storm', 'Storm over the keep', 'epic', 0x6a7bd8),
  e('skin_mage', 'skin_mage_void', 'Mage – Void', 'epic', 0x5b2a8c, 'mage'),
  // Levels 41+ (prestige tier; the XP curve makes these very slow).
  e('army_color', 'army_color_bronze', 'Bronze', 'epic', 0xa8742f),
  e('army_color', 'army_color_onyx', 'Onyx', 'epic', 0x16171c),
  e('title', 'title_ironbound', 'Ironbound', 'epic'),
  e('banner', 'banner_stag', 'Stag', 'epic', 0x7a5a34),
  e('banner', 'banner_crown', 'Crown', 'epic', 0xf2c94c),
  e('skin_thief', 'skin_thief_ghost', 'Thief – Ghost', 'epic', 0xdfe6ee, 'thief'),
  e('victory_def', 'victory_def_dawn', 'Dawn over the walls', 'epic', 0xffc477),
  e('emblem', 'emblem_rank_6', 'Rank emblem VI', 'legendary', 0xffd36b),
  e('title', 'title_unbroken', 'The Unbroken', 'legendary'),
  e('banner', 'banner_eagle', 'Eagle', 'legendary', 0xe8e1c9),
  e('banner', 'banner_sun', 'Sun', 'legendary', 0xffe27a),
  e('title', 'title_oathkeeper', 'Oathkeeper', 'legendary'),
  e('title', 'title_siege_lord', 'Siege Lord', 'legendary'),
];

const DEFAULTS: readonly Cosmetic[] = [
  ['skin_knight', 'skin_knight_default', 'Knight – Standard', 'knight'],
  ['skin_archer', 'skin_archer_default', 'Archer – Standard', 'archer'],
  ['skin_mage', 'skin_mage_default', 'Mage – Standard', 'mage'],
  ['skin_thief', 'skin_thief_default', 'Thief – Standard', 'thief'],
  ['army_color', 'army_color_default', 'Standard colours', null],
  ['banner', 'banner_default', 'Plain banner', null],
  ['wall_style', 'wall_style_default', 'Stone', null],
  ['victory_att', 'victory_att_default', 'Standard', null],
  ['victory_def', 'victory_def_default', 'Standard', null],
  ['title', 'title_default', 'Recruit', null],
  ['emblem', 'emblem_default', 'No emblem', null],
].map(([kind, id, name, hero]) => ({
  id: id as string,
  kind: kind as CosmeticSlot,
  name: name as string,
  hero: hero as Cosmetic['hero'],
  rarity: 'default' as const,
  unlock: { type: 'default' as const },
}));

const LEAGUE_EMBLEMS: readonly Cosmetic[] = LEAGUES.map((league) => ({
  id: `emblem_league_${league}`,
  kind: 'emblem' as const,
  name: `${league[0]!.toUpperCase()}${league.slice(1)} league emblem`,
  hero: null,
  rarity: 'rare' as const,
  unlock: { type: 'league' as const, league },
}));

const LEVEL_COSMETICS: readonly Cosmetic[] = LEVEL_ITEMS.map((it, i) => ({
  id: it.id,
  kind: it.kind,
  name: it.name,
  hero: it.hero ?? null,
  rarity: it.rarity,
  unlock: { type: 'level' as const, level: i + 2 },
  color: it.color,
}));

/** Every cosmetic (defaults first). */
export const CATALOG: readonly Cosmetic[] = [...DEFAULTS, ...LEVEL_COSMETICS, ...LEAGUE_EMBLEMS];

export const CATALOG_BY_ID: ReadonlyMap<string, Cosmetic> = new Map(CATALOG.map((c) => [c.id, c]));

/** Level → item granted at that level (2 … `LEVEL_REWARD_MAX`). */
export const LEVEL_REWARDS: ReadonlyMap<number, Cosmetic> = new Map(
  LEVEL_COSMETICS.map((c) => [(c.unlock as { level: number }).level, c]),
);
export const LEVEL_REWARD_MAX = LEVEL_COSMETICS.length + 1;

export function cosmeticsOfSlot(slot: CosmeticSlot): Cosmetic[] {
  return CATALOG.filter((c) => c.kind === slot);
}

/** Default item of every slot, used when nothing else is equipped. */
export function defaultEquipped(): Record<CosmeticSlot, string> {
  const out = {} as Record<CosmeticSlot, string>;
  for (const c of DEFAULTS) out[c.kind] = c.id;
  return out;
}

/** Equipped items by slot as sent in `welcome` / `cosmetics` (missing slot = default). */
export type EquippedSet = Partial<Record<CosmeticSlot, string>>;

export const isCosmeticSlot = (s: string): s is CosmeticSlot =>
  (COSMETIC_SLOTS as readonly string[]).includes(s);

/** XP needed to go from level n to n+1 (TECH_PLAN §10.3). */
export const xpForLevel = (n: number): number => 500 + 100 * (n - 1);

/** Level and progress inside it for a total XP amount. */
export function levelFromXp(totalXp: number): { level: number; into: number; need: number } {
  let level = 1;
  let rest = Math.max(0, Math.floor(totalXp));
  while (rest >= xpForLevel(level)) {
    rest -= xpForLevel(level);
    level++;
  }
  return { level, into: rest, need: xpForLevel(level) };
}

/** Stable text of the SQL seed for this catalog (used by `tools/gen-catalog-seed.ts`). */
export function catalogSeedSql(): string {
  const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
  const rows = CATALOG.filter((c) => c.rarity !== 'default').map(
    (c) =>
      `  (${q(c.id)},${q(c.kind)},${q(c.name)},${c.hero ? q(c.hero) : 'null'},${q(c.rarity)},${q(JSON.stringify(c.unlock))})`,
  );
  return [
    '-- SIEGE P11-1: full cosmetics catalog (TECH_PLAN §13). GENERATED by `pnpm catalog:seed` from',
    '-- packages/shared/src/catalog.ts. Do not edit by hand; the default items are in 0002_seed.sql.',
    'insert into public.cosmetics (id, kind, name, hero, rarity, unlock) values',
    rows.join(',\n'),
    'on conflict (id) do update set kind = excluded.kind, name = excluded.name, hero = excluded.hero,',
    '  rarity = excluded.rarity, unlock = excluded.unlock;',
    '',
  ].join('\n');
}
