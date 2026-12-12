import { describe, expect, it } from 'vitest';
import { EMPTY_LOOK, lookOf, mixHex } from '../render/cosmetics';

describe('cosmetic placeholder looks (P11-5)', () => {
  it('defaults change nothing', () => {
    expect(lookOf(null)).toBe(EMPTY_LOOK);
    expect(lookOf({ army_color: 'army_color_default', wall_style: 'wall_style_default' })).toEqual(
      {},
    );
  });

  it('army colour, skin and wall style map to tints', () => {
    const look = lookOf({
      army_color: 'army_color_crimson',
      skin_knight: 'skin_knight_steel',
      wall_style: 'wall_style_basalt',
      title: 'title_squire',
    });
    expect(look.team).toBe(0xb3202a);
    expect(look.skin).toEqual({ knight: 0xc9d1d9 });
    expect(look.wall).toBe(0x4a4f57);
  });

  it('mixHex interpolates per channel', () => {
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mixHex(0x102030, 0x102030, 0.7)).toBe(0x102030);
  });
});
