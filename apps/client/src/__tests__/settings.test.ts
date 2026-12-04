import { beforeEach, describe, expect, it } from 'vitest';
import {
  ACTIONS,
  findConflict,
  keyOf,
  matches,
  reloadKeys,
  resetKeys,
  setKey,
} from '../settings/keys';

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

describe('key bindings (§11.7)', () => {
  it('defaults have no conflicts inside a mode', () => {
    for (const a of ACTIONS) expect(findConflict(a.id, keyOf(a.id))).toBeNull();
  });

  it('rejects a key used in the same mode and names the other action', () => {
    const r = setKey('camCore', 'KeyX');
    expect(r.ok).toBe(false);
    expect(keyOf('camCore')).toBe('KeyC');
  });

  it('allows the same key in different modes', () => {
    expect(setKey('abilityQ', 'KeyH').ok).toBe(true); // hero Q → H, commander hold uses H
  });

  it('a "both" action collides with every mode', () => {
    expect(setKey('toggleHero', 'KeyC').ok).toBe(false);
    expect(setKey('toggleHero', 'KeyB').ok).toBe(false); // wheelPurchase in hero mode
  });

  it('persists and resets', () => {
    expect(setKey('camCore', 'KeyJ').ok).toBe(true);
    reloadKeys();
    expect(keyOf('camCore')).toBe('KeyJ');
    resetKeys();
    reloadKeys();
    expect(keyOf('camCore')).toBe('KeyC');
  });

  it('sprint accepts either Shift', () => {
    expect(matches('heroSprint', 'ShiftRight')).toBe(true);
    expect(matches('heroSprint', 'KeyZ')).toBe(false);
  });
});
