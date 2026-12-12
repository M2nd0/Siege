import { CAMERA } from '@siege/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  boxResult,
  dragPan,
  leftClickAction,
  mouseRole,
  rotateDelta,
  sameTypeIds,
} from '../input/mapping';
import { ACTIONS, findConflict, keyOf, reloadKeys, setKey } from '../settings/keys';
import { getInvertRotate, setInvertRotate } from '../settings/prefs';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  },
  configurable: true,
});

beforeEach(() => {
  store.clear();
  reloadKeys();
});

describe('commander mouse buttons (UNIT_CONTROL v1.2 §3)', () => {
  it('LMB selects, RMB orders, MMB pans, Alt+MMB rotates', () => {
    expect(mouseRole(0)).toBe('primary');
    expect(mouseRole(1)).toBe('pan');
    expect(mouseRole(1, true)).toBe('rotate');
    expect(mouseRole(2)).toBe('order');
    expect(mouseRole(3)).toBeNull();
  });
});

describe('left click (S1)', () => {
  const none = { shift: false, ctrl: false };
  it('selects own units / structures / enemies; ground clears', () => {
    expect(leftClickAction('ownUnit', none)).toBe('select');
    expect(leftClickAction('ownStructure', none)).toBe('select');
    expect(leftClickAction('enemy', none)).toBe('select');
    expect(leftClickAction('ground', none)).toBe('clear');
  });
  it('Shift toggles an own unit, Ctrl removes it, modifiers never clear', () => {
    expect(leftClickAction('ownUnit', { shift: true, ctrl: false })).toBe('toggle');
    expect(leftClickAction('ownUnit', { shift: false, ctrl: true })).toBe('remove');
    for (const t of ['ground', 'enemy', 'neutral', 'ownStructure'] as const) {
      expect(leftClickAction(t, { shift: true, ctrl: false })).toBe('none');
      expect(leftClickAction(t, { shift: false, ctrl: true })).toBe('none');
    }
  });
});

describe('box / Shift / Ctrl selection', () => {
  it('Shift adds repeatedly without clearing', () => {
    const shift = { shift: true, ctrl: false };
    let sel = boxResult(new Set(), [1, 2], false);
    sel = boxResult(sel, [3], shift);
    sel = boxResult(sel, [2, 4], shift);
    expect([...sel].sort()).toEqual([1, 2, 3, 4]);
  });
  it('a single Shift-click toggles', () => {
    const shift = { shift: true, ctrl: false };
    expect([...boxResult(new Set([1, 2]), [2], shift, true)]).toEqual([1]);
    expect([...boxResult(new Set([1]), [2], shift, true)].sort()).toEqual([1, 2]);
  });
  it('Ctrl removes the boxed units', () => {
    expect([...boxResult(new Set([1, 2, 3]), [2, 9], { shift: false, ctrl: true })].sort()).toEqual(
      [1, 3],
    );
  });
  it('without a modifier the box replaces the selection', () => {
    expect([...boxResult(new Set([1, 2]), [5], false)]).toEqual([5]);
  });
});

describe('Q same type', () => {
  it('picks on-screen units of any selected type', () => {
    const on = [
      { id: 1, type: 'footman' },
      { id: 2, type: 'archer' },
      { id: 3, type: 'ram' },
      { id: 4, type: 'footman' },
    ];
    expect(sameTypeIds(new Set(['footman', 'ram']), on)).toEqual([1, 3, 4]);
    expect(sameTypeIds(new Set(), on)).toEqual([]);
  });
});

describe('camera drags', () => {
  it('rotation follows the drag and inverts', () => {
    expect(rotateDelta(10, false)).toBeCloseTo(10 * CAMERA.dragRotatePerPx);
    expect(rotateDelta(10, true)).toBeCloseTo(-10 * CAMERA.dragRotatePerPx);
  });
  it('MMB pan grabs the map and scales with height', () => {
    const a = dragPan(10, 0, 50);
    expect(a.right).toBeLessThan(0);
    expect(dragPan(0, 10, 50).forward).toBeGreaterThan(0);
    expect(Math.abs(dragPan(10, 0, 100).right)).toBeCloseTo(2 * Math.abs(a.right));
  });
  it('invert setting persists', () => {
    expect(getInvertRotate()).toBe(false);
    setInvertRotate(true);
    expect(getInvertRotate()).toBe(true);
    expect(store.get('siege.invertRotate')).toBe('1');
  });
});

describe('key bindings', () => {
  it('no keyboard camera movement remains', () => {
    const ids = ACTIONS.map((a) => a.id as string);
    for (const gone of ['panUp', 'panDown', 'panLeft', 'panRight', 'rotLeft', 'rotRight'])
      expect(ids).not.toContain(gone);
  });
  it('the commander order keys never collide (S7)', () => {
    expect(keyOf('selectSameType')).toBe('KeyQ');
    const ids = [
      'selectSameType',
      'attackMove',
      'patrol',
      'guard',
      'stop',
      'hold',
      'selectIdle',
      'selectArmy',
      'formationPreset',
    ] as const;
    for (const id of ids) expect(findConflict(id, keyOf(id))).toBeNull();
    // Camera keys are not keyboard-driven, so A stays attack-move; Ctrl+A is a different binding.
    expect(keyOf('attackMove')).toBe('KeyA');
    expect(keyOf('selectArmy')).toBe('KeyA');
    expect(setKey('patrol', 'KeyC').ok).toBe(false); // camera-to-core
    expect(setKey('patrol', 'KeyA').ok).toBe(false); // attack-move
    expect(setKey('attackMove', 'KeyZ').ok).toBe(true);
    expect(setKey('patrol', 'KeyA').ok).toBe(true);
  });
});
