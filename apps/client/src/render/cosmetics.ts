/** Placeholder look of equipped cosmetics (TECH_PLAN §13; real art is P12/P13). */
import { CATALOG_BY_ID, type EquippedSet } from '@siege/shared/catalog';
import type { HeroClass } from '@siege/shared';

export interface Look {
  /** Army colour: mixed into the viewer-relative team colour (readability stays). */
  team?: number;
  /** Hero skin tints per class. */
  skin?: Partial<Record<HeroClass, number>>;
  /** Wall and tower style tint (the owner's, i.e. the defender's, structures). */
  wall?: number;
}

export const EMPTY_LOOK: Look = {};

export function mixHex(a: number, b: number, t: number): number {
  const ch = (shift: number): number =>
    Math.round(((a >> shift) & 0xff) * (1 - t) + ((b >> shift) & 0xff) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

const HEROES: readonly HeroClass[] = ['knight', 'archer', 'mage', 'thief'];

/** Look of one player's equipped set; defaults (no colour) change nothing. */
export function lookOf(set: EquippedSet | null | undefined): Look {
  if (!set) return EMPTY_LOOK;
  const color = (id: string | undefined): number | undefined =>
    id ? CATALOG_BY_ID.get(id)?.color : undefined;
  const look: Look = {};
  const team = color(set.army_color);
  if (team !== undefined) look.team = team;
  const wall = color(set.wall_style);
  if (wall !== undefined) look.wall = wall;
  for (const h of HEROES) {
    const c = color(set[`skin_${h}`]);
    if (c !== undefined) (look.skin ??= {})[h] = c;
  }
  return look;
}
