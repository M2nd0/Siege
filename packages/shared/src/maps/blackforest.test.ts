import { describe, expect, it } from 'vitest';
import { BLACKFOREST } from './blackforest';
import { buildMap, sampleHeight } from './build';
import { CellFlag, WALLWALK_NONE, Zone, ROUTE_IDS } from './types';

const map = buildMap(BLACKFOREST);
const N = map.size;
const occupied = new Set(map.structures.flatMap((s) => s.cells));
const passable = (x: number, z: number): boolean => {
  const c = Math.floor(z) * N + Math.floor(x);
  return !occupied.has(c) && (map.cellFlags[c]! & CellFlag.STATIC_BLOCKED) === 0;
};

describe('Black Forest map builder', () => {
  it('has the expected wall segment counts', () => {
    const count = (t: string, prefix: string) =>
      map.structures.filter((s) => s.type === t && s.key.startsWith(prefix)).length;
    const outerWalls = count('map_wall', 'outer') + count('map_wall_weak', 'outer');
    expect(outerWalls).toBe(78);
    expect(count('map_wall_weak', 'outer_west')).toBe(10);
    expect(count('map_gate', 'outer_gate')).toBe(1);
    expect(count('map_inner_wall', 'inner')).toBe(22);
    expect(count('map_inner_gate', 'inner_gate')).toBe(1);
    expect(count('core', 'core')).toBe(1);
  });

  it('places the gates and weak wall per §5.2', () => {
    const gate = map.structures.find((s) => s.type === 'map_gate')!;
    expect(gate.rect).toEqual({ x0: 150, x1: 152, z0: 124, z1: 132 });
    const inner = map.structures.find((s) => s.type === 'map_inner_gate')!;
    expect(inner.rect).toEqual({ x0: 122, x1: 124, z0: 124, z1: 132 });
    for (const s of map.structures.filter((x) => x.type === 'map_wall_weak')) {
      expect(s.rect.x0).toBe(72);
      expect(s.rect.z0).toBeGreaterThanOrEqual(108);
      expect(s.rect.z1).toBeLessThanOrEqual(148);
    }
  });

  it('puts the core at (112,128) with radius 2', () => {
    const core = map.structures.find((s) => s.type === 'core')!;
    expect(core.center).toEqual({ x: 112, z: 128 });
    expect(core.cells.length).toBe(12);
    for (const c of core.cells) {
      expect(Math.hypot((c % N) + 0.5 - 112, Math.floor(c / N) + 0.5 - 128)).toBeLessThanOrEqual(2);
    }
  });

  it('has every route waypoint and tunnel point on a passable cell', () => {
    for (const r of ROUTE_IDS) {
      for (const p of BLACKFOREST.routes[r])
        expect(passable(p.x, p.z), `${r} ${p.x},${p.z}`).toBe(true);
    }
    for (const p of BLACKFOREST.tunnelPath) expect(passable(p.x, p.z)).toBe(true);
    expect(passable(BLACKFOREST.attackerSpawn.x, BLACKFOREST.attackerSpawn.z)).toBe(true);
    expect(passable(BLACKFOREST.defenderSpawn.x, BLACKFOREST.defenderSpawn.z)).toBe(true);
  });

  it('keeps build zones off the moat and off structures', () => {
    let foregate = 0;
    let courtyard = 0;
    let core = 0;
    let wall = 0;
    for (let c = 0; c < N * N; c++) {
      const z = map.zones[c]!;
      if (z & (Zone.FOREGATE | Zone.COURTYARD | Zone.CORE)) {
        expect(map.cellFlags[c]! & CellFlag.MOAT).toBe(0);
        expect(occupied.has(c)).toBe(false);
      }
      if (z & Zone.WALL) expect(map.wallWalkOwner[c]).not.toBe(WALLWALK_NONE);
      if (z & Zone.FOREGATE) foregate++;
      if (z & Zone.COURTYARD) courtyard++;
      if (z & Zone.CORE) core++;
      if (z & Zone.WALL) wall++;
    }
    expect(foregate).toBe(15 * 36);
    expect(courtyard).toBeGreaterThan(3000);
    expect(core).toBeGreaterThan(300);
    expect(wall).toBeGreaterThan(300);
  });

  it('builds the moat around the wall with a bridge at the gate', () => {
    const flag = (x: number, z: number) => map.cellFlags[z * N + x]!;
    expect(flag(160 - 5, 100) & CellFlag.MOAT).not.toBe(0); // east moat
    expect(flag(68, 128) & CellFlag.MOAT).not.toBe(0); // west moat
    expect(flag(155, 128) & CellFlag.MOAT).toBe(0); // bridge
    expect(flag(155, 128) & CellFlag.BRIDGE).not.toBe(0);
    expect(flag(160, 128) & CellFlag.MOAT).toBe(0);
    expect(sampleHeight(map, 68.5, 128.5)).toBeCloseTo(-2);
    expect(sampleHeight(map, 200, 72)).toBeCloseTo(10);
    expect(sampleHeight(map, 240, 128)).toBe(0);
  });

  it('marks forest far from the castle but not on route corridors or the deploy zone', () => {
    const flag = (x: number, z: number) => map.cellFlags[z * N + x]!;
    expect(flag(10, 10) & CellFlag.FOREST).not.toBe(0);
    expect(flag(200, 128) & CellFlag.FOREST).toBe(0); // R1 corridor
    expect(flag(240, 128) & CellFlag.FOREST).toBe(0); // deploy zone
    expect(flag(112, 128) & CellFlag.FOREST).toBe(0);
  });

  it('links every stair ground cell to a wall-walk cell', () => {
    expect(map.stairs.length).toBe(6);
    for (const s of map.stairs) {
      expect(map.cellFlags[s.ground]! & CellFlag.STAIR).not.toBe(0);
      expect(map.wallWalkOwner[s.wall]).not.toBe(WALLWALK_NONE);
      const d = Math.hypot(
        (s.ground % N) - (s.wall % N),
        Math.floor(s.ground / N) - Math.floor(s.wall / N),
      );
      expect(d).toBeLessThan(4);
    }
  });
});
