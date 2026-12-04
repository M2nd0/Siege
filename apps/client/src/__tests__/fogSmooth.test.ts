import { describe, expect, it } from 'vitest';
import { FOG_NEVER, FOG_VISIBLE, FogOfWar } from '../render/fogOfWar';

describe('fog fade', () => {
  it('shows the first grid at once, then eases later changes', () => {
    const fog = new FogOfWar(100, 2);
    const explored = new Uint8Array(4);
    fog.update(new Uint8Array([0, 0, 0, 0]), explored, 2);
    const tex = fog.texture.image.data as Uint8Array;
    expect([...tex]).toEqual([FOG_NEVER, FOG_NEVER, FOG_NEVER, FOG_NEVER]);
    fog.update(new Uint8Array([1, 0, 0, 0]), explored, 2);
    fog.step(0.05);
    expect(tex[0]).toBeGreaterThan(FOG_NEVER);
    expect(tex[0]).toBeLessThan(FOG_VISIBLE);
    for (let i = 0; i < 20; i++) fog.step(0.05);
    expect(tex[0]).toBe(FOG_VISIBLE);
  });
});
