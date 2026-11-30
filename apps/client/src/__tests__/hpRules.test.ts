import { describe, expect, it } from 'vitest';
import { ViewFlag } from '@siege/shared';
import { hpBarVisible } from '../render/entities/hpRules';
import { fogTexels, FOG_EXPLORED, FOG_NEVER, FOG_VISIBLE } from '../render/fogOfWar';

const e = (kind: 'Unit' | 'Hero' | 'Structure', type: string, hp = 100, flags = 0) => ({
  kind,
  type: type as never,
  hp,
  maxHp: 100,
  flags,
});

describe('HP bar rules (TECH_PLAN §11.3)', () => {
  it('always for heroes, siege machines, gates, towers and the core', () => {
    for (const x of [
      e('Hero', 'knight'),
      e('Unit', 'ram'),
      e('Unit', 'catapult'),
      e('Unit', 'siegeTower'),
      e('Structure', 'map_gate'),
      e('Structure', 'arrowTower'),
      e('Structure', 'core'),
    ])
      expect(hpBarVisible(x, false, Infinity), x.type).toBe(true);
  });

  it('walls only below 100 %, never as rubble', () => {
    expect(hpBarVisible(e('Structure', 'map_wall'), false, Infinity)).toBe(false);
    expect(hpBarVisible(e('Structure', 'map_wall', 99), false, Infinity)).toBe(true);
    expect(hpBarVisible(e('Structure', 'stoneWall', 50), false, Infinity)).toBe(true);
    expect(hpBarVisible(e('Structure', 'map_wall', 0, ViewFlag.RUBBLE), false, 0)).toBe(false);
  });

  it('infantry only when selected or damaged in the last 3 s', () => {
    const u = e('Unit', 'swordsman', 80);
    expect(hpBarVisible(u, false, Infinity)).toBe(false);
    expect(hpBarVisible(u, true, Infinity)).toBe(true);
    expect(hpBarVisible(u, false, 2.9)).toBe(true);
    expect(hpBarVisible(u, false, 3.1)).toBe(false);
  });

  it('traps never show a bar', () => {
    expect(hpBarVisible(e('Structure', 'spikes', 10), true, 0)).toBe(false);
  });
});

describe('fog texels (TECH_PLAN §11.3)', () => {
  it('visible / explored / never seen', () => {
    const out = new Uint8Array(3);
    fogTexels(new Uint8Array([1, 0, 0]), new Uint8Array([1, 1, 0]), out);
    expect([...out]).toEqual([FOG_VISIBLE, FOG_EXPLORED, FOG_NEVER]);
  });
});
