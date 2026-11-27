import { describe, expect, it } from 'vitest';
import { EntityIdAllocator, otherPlayer, otherSide, toEntityId } from './types';

describe('types', () => {
  it('ids increase and are never reused', () => {
    const alloc = new EntityIdAllocator();
    const ids = Array.from({ length: 100 }, () => alloc.next());
    expect(new Set(ids).size).toBe(100);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });
  it('rejects non-uint32 ids', () => {
    expect(() => toEntityId(-1)).toThrow();
    expect(() => toEntityId(1.5)).toThrow();
    expect(() => toEntityId(2 ** 32)).toThrow();
  });
  it('other side / player', () => {
    expect(otherSide('ATT')).toBe('DEF');
    expect(otherPlayer(0)).toBe(1);
  });
});
