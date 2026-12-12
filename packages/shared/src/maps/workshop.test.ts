import { describe, expect, it } from 'vitest';
import { isWorkshopId, parseMapRef } from './workshop';

describe('map references (MAP_EDITOR_PLAN D7)', () => {
  it('accepts the official map and workshop ids', () => {
    expect(parseMapRef({ kind: 'official', id: 'blackforest' })).toEqual({
      kind: 'official',
      id: 'blackforest',
    });
    const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(parseMapRef({ kind: 'workshop', id: uuid })).toEqual({ kind: 'workshop', id: uuid });
  });

  it('rejects unknown kinds, other official ids and non-uuid workshop ids', () => {
    expect(parseMapRef({ kind: 'official', id: 'other' })).toBeNull();
    expect(parseMapRef({ kind: 'workshop', id: 'blackforest' })).toBeNull();
    expect(parseMapRef({ kind: 'workshop', id: "x'; drop" })).toBeNull();
    expect(parseMapRef(null)).toBeNull();
    expect(isWorkshopId('not-a-uuid')).toBe(false);
  });
});
