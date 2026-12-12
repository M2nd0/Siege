import { describe, expect, it } from 'vitest';
import { CellFlag, Zone } from '@siege/shared';
import { checkPlacement } from '../structures/build';
import { newWorld } from './helpers';

describe('attacker build belt around the forest (DECISIONS 2026-12-11)', () => {
  const w = newWorld();
  const N = w.map.size;
  const def = w.map.def;
  const C = def.castleCenter;
  const inner = def.forest.minDistFromCenter;
  const outer = inner + def.attBelt.width;

  const belt: { x: number; z: number }[] = [];
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++) {
      if (w.map.zones[z * N + x]! & Zone.ATT_BELT) belt.push({ x: x + 0.5, z: z + 0.5 });
    }

  it('is a ring of forest ground at the forest edge, never near the castle', () => {
    expect(belt.length).toBeGreaterThan(1000);
    for (const p of belt) {
      const d = Math.hypot(p.x - C.x, p.z - C.z);
      expect(d).toBeGreaterThan(inner);
      expect(d).toBeLessThanOrEqual(outer);
    }
  });

  it('reaches every side of the castle', () => {
    const sides = { east: 0, west: 0, north: 0, south: 0 };
    for (const p of belt) {
      const dx = p.x - C.x;
      const dz = p.z - C.z;
      if (Math.abs(dx) >= Math.abs(dz)) sides[dx > 0 ? 'east' : 'west']++;
      else sides[dz > 0 ? 'south' : 'north']++;
    }
    for (const [side, n] of Object.entries(sides)) expect(n, side).toBeGreaterThan(150);
  });

  it('lets the attacker place production buildings on the west side, but not the defender', () => {
    let spot: { x: number; z: number } | null = null;
    for (const p of belt) {
      if (p.x > C.x - 80) continue;
      const x = Math.floor(p.x);
      const z = Math.floor(p.z);
      let free = true;
      for (let dz = 0; dz < 4 && free; dz++)
        for (let dx = 0; dx < 4 && free; dx++) {
          const c = (z + dz) * N + x + dx;
          free =
            (w.map.zones[c]! & Zone.ATT_BELT) !== 0 &&
            (w.map.cellFlags[c]! & CellFlag.FOREST) !== 0 &&
            w.nav.structAt[c] === 0;
        }
      if (free) {
        spot = { x, z };
        break;
      }
    }
    expect(spot).not.toBeNull();
    expect(checkPlacement(w, 'armory', spot!.x, spot!.z, 0).ok).toBe(true);
    expect(checkPlacement(w, 'barracks', spot!.x, spot!.z, 0).ok).toBe(false);
  });
});
