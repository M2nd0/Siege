import { describe, expect, it } from 'vitest';
import {
  CATALOG,
  COSMETIC_SLOTS,
  LEVEL_REWARDS,
  LEVEL_REWARD_MAX,
  levelFromXp,
  xpForLevel,
} from './catalog';

describe('catalog (TECH_PLAN §13)', () => {
  it('has the item counts of §13', () => {
    const n = (slot: string): number => CATALOG.filter((c) => c.kind === slot).length;
    for (const hero of ['knight', 'archer', 'mage', 'thief']) expect(n(`skin_${hero}`)).toBe(4);
    expect(n('army_color')).toBe(8);
    expect(n('banner')).toBe(10);
    expect(n('wall_style')).toBe(4);
    expect(n('victory_att')).toBe(4);
    expect(n('victory_def')).toBe(4);
    expect(n('title')).toBe(12);
    // 1 "no emblem" + 6 league emblems + 6 level emblems
    expect(n('emblem')).toBe(13);
    expect(CATALOG.filter((c) => c.unlock.type === 'league')).toHaveLength(6);
  });

  it('every slot has exactly one default and kinds are valid slots', () => {
    for (const slot of COSMETIC_SLOTS) {
      expect(CATALOG.filter((c) => c.kind === slot && c.rarity === 'default')).toHaveLength(1);
    }
  });

  it('level rewards: one item per level from 2 to at least 40, no gaps', () => {
    expect(LEVEL_REWARD_MAX).toBeGreaterThanOrEqual(40);
    for (let l = 2; l <= LEVEL_REWARD_MAX; l++) expect(LEVEL_REWARDS.get(l)).toBeDefined();
    const levelItems = CATALOG.filter((c) => c.unlock.type === 'level');
    expect(levelItems).toHaveLength(LEVEL_REWARD_MAX - 1);
  });

  it('XP curve: 500 + 100 × (n − 1) per level', () => {
    expect(xpForLevel(1)).toBe(500);
    expect(xpForLevel(2)).toBe(600);
    expect(levelFromXp(0)).toEqual({ level: 1, into: 0, need: 500 });
    expect(levelFromXp(500)).toEqual({ level: 2, into: 0, need: 600 });
    expect(levelFromXp(1250)).toEqual({ level: 3, into: 150, need: 700 });
  });
});
