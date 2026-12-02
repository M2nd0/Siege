import { describe, expect, it } from 'vitest';
import { SIDE_YAW, wallExtent, wallSide } from '../render/world/wallFit';

const C = { x: 112, z: 128 };

describe('map wall placement', () => {
  it('side comes from the map key, also for square corner pieces', () => {
    expect(wallSide('outer_east_0', 151, 91, C)).toBe('east');
    expect(wallSide('outer_north_19', 150, 89, C)).toBe('north');
    expect(wallSide('inner_west_2', 100, 120, C)).toBe('west');
  });
  it('gates (no side in the key) use the direction away from the centre', () => {
    expect(wallSide('outer_gate', 151, 128, C)).toBe('east');
    expect(wallSide('inner_gate', 112, 100, C)).toBe('north');
  });
  it('outward yaw turns the model +Z face away from the castle', () => {
    const out = (yaw: number) => ({ x: Math.round(Math.sin(yaw)), z: Math.round(Math.cos(yaw)) });
    expect(out(SIDE_YAW.south)).toEqual({ x: 0, z: 1 });
    expect(out(SIDE_YAW.north)).toEqual({ x: 0, z: -1 });
    expect(out(SIDE_YAW.east)).toEqual({ x: 1, z: 0 });
    expect(out(SIDE_YAW.west)).toEqual({ x: -1, z: 0 });
  });
  it('the model runs along the side whatever the footprint aspect', () => {
    expect(wallExtent(SIDE_YAW.north, 4, 2)).toEqual({ len: 4, thick: 2, turned: false });
    expect(wallExtent(SIDE_YAW.east, 2, 4)).toEqual({ len: 4, thick: 2, turned: true });
    expect(wallExtent(SIDE_YAW.east, 2, 2)).toEqual({ len: 2, thick: 2, turned: true });
  });
});
