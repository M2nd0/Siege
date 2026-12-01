import { describe, expect, it } from 'vitest';
import { UnitState, ViewFlag } from '@siege/shared';
import { pickClip } from '../assets/modelObject';

const all = (): boolean => true;
const base = { state: UnitState.IDLE as number, flags: 0, speed: 0, hitAgo: 9 };

describe('animation state from the snapshot (P12-4)', () => {
  it('maps idle, walk, run, climb, attack variants, hold and carry', () => {
    expect(pickClip('Unit', 'swordsman', base, all)).toBe('idle');
    expect(pickClip('Unit', 'swordsman', { ...base, speed: 2 }, all)).toBe('walk');
    expect(pickClip('Unit', 'swordsman', { ...base, speed: 6 }, all)).toBe('run');
    expect(pickClip('Unit', 'swordsman', { ...base, state: UnitState.CLIMBING }, all)).toBe(
      'climb',
    );
    const atk = { ...base, state: UnitState.ATTACKING };
    expect(pickClip('Unit', 'swordsman', atk, all)).toBe('attack_melee');
    expect(pickClip('Unit', 'archer', atk, all)).toBe('attack_ranged');
    expect(pickClip('Unit', 'priest', atk, all)).toBe('cast');
    expect(pickClip('Hero', 'mage', atk, all)).toBe('cast');
    expect(pickClip('Hero', 'archer', atk, all)).toBe('attack_ranged');
    expect(pickClip('Unit', 'shieldbearer', { ...base, state: UnitState.HOLD }, all)).toBe('block');
    expect(pickClip('Unit', 'ladderBearer', { ...base, speed: 2 }, all)).toBe('carry');
  });

  it('plays the hit reaction right after damage and idles when stunned', () => {
    expect(pickClip('Unit', 'swordsman', { ...base, hitAgo: 0.1, speed: 3 }, all)).toBe('hit');
    expect(pickClip('Unit', 'swordsman', { ...base, flags: ViewFlag.STUNNED, speed: 3 }, all)).toBe(
      'idle',
    );
  });

  it('falls back to idle when a clip is missing', () => {
    expect(pickClip('Unit', 'swordsman', { ...base, speed: 2 }, (n) => n === 'idle')).toBe('idle');
  });
});
