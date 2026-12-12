import { HERO_CLASSES, WHEEL_OPTIONS } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { ABILITY_FX } from '../render/heroView';
import { WHEEL_LABELS, abilitySlots, wheelOptions, wheelPick } from '../ui/heroNames';

describe('hero wheels (P8-5)', () => {
  it('command and purchase wheels cover every option of both sides', () => {
    for (const side of ['ATT', 'DEF'] as const) {
      const all = [...wheelOptions(side, 'command'), ...wheelOptions(side, 'purchase')];
      expect(all).toEqual([...WHEEL_OPTIONS[side]].filter((o) => !o.startsWith('sendTemplate')));
      expect(wheelOptions(side, 'command')).toHaveLength(4);
      expect(wheelOptions(side, 'purchase')).toHaveLength(side === 'ATT' ? 2 : 5);
      for (const o of all) expect(WHEEL_LABELS[o]).toBeTruthy();
    }
  });

  it('picks the option in the pointer direction, none inside the dead zone', () => {
    expect(wheelPick(4, 0, -100, 40)).toBe(0); // up
    expect(wheelPick(4, 100, 0, 40)).toBe(1); // right
    expect(wheelPick(4, 0, 100, 40)).toBe(2); // down
    expect(wheelPick(4, -100, 0, 40)).toBe(3); // left
    expect(wheelPick(5, 0, -100, 40)).toBe(0);
    expect(wheelPick(4, 10, 10, 40)).toBeNull();
  });
});

describe('hero abilities (P8-3)', () => {
  it('every class has a local effect for its attack and Q / E / R', () => {
    for (const c of HERO_CLASSES) {
      for (const k of ['LMB', 'Q', 'E', 'R'] as const) {
        expect(ABILITY_FX[c][k].radius).toBeGreaterThan(0);
      }
      for (const side of ['ATT', 'DEF'] as const) {
        expect(abilitySlots(c, side).map((s) => s.key)).toEqual(['Q', 'E', 'R']);
      }
    }
  });
});
