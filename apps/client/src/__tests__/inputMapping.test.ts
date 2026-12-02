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
import { ACTIONS, findConflict, keyOf, reloadKeys } from '../settings/keys';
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

describe('commander mouse buttons (§11.4)', () => {
  it('LMB is primary, MMB pans, RMB rotates', () => {
    expect(mouseRole(0)).toBe('primary');
    expect(mouseRole(1)).toBe('pan');
    expect(mouseRole(2)).toBe('rotate');
    expect(mouseRole(3)).toBeNull();
  });
});

describe('left click', () => {
  it('own unit selects, Shift adds', () => {
    expect(leftClickAction('ownUnit', false, false)).toBe('select');
    expect(leftClickAction('ownUnit', true, false)).toBe('select');
    expect(leftClickAction('ownUnit', true, true)).toBe('add');
  });
  it('ground moves selected units, else clears', () => {
    expect(leftClickAction('ground', true, false)).toBe('move');
    expect(leftClickAction('ground', false, false)).toBe('clear');
  });
  it('enemy is attacked by selected units, else inspected', () => {
    expect(leftClickAction('enemy', true, false)).toBe('attack');
    expect(leftClickAction('enemy', false, false)).toBe('select');
  });
  it('Shift never orders and never clears', () => {
    for (const t of ['ground', 'enemy', 'ownStructure', 'neutral'] as const) {
      expect(leftClickAction(t, true, true)).toBe('none');
      expect(leftClickAction(t, false, true)).toBe('none');
    }
  });
  it('own structure selects it', () => {
    expect(leftClickAction('ownStructure', true, false)).toBe('select');
  });
});

describe('box / Shift selection', () => {
  it('Shift adds repeatedly without clearing or toggling', () => {
    let sel = boxResult(new Set(), [1, 2], false);
    sel = boxResult(sel, [3], true);
    sel = boxResult(sel, [2, 4], true);
    sel = boxResult(sel, [1], true);
    expect([...sel].sort()).toEqual([1, 2, 3, 4]);
  });
  it('without Shift the box replaces the selection', () => {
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
  it('Q selects same type; A/S/H orders have no conflicts', () => {
    expect(keyOf('selectSameType')).toBe('KeyQ');
    for (const id of ['selectSameType', 'attackMove', 'stop', 'hold'] as const)
      expect(findConflict(id, keyOf(id))).toBeNull();
  });
});
