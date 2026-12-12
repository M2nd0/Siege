import { describe, expect, it } from 'vitest';
import {
  BUILT_STRUCTURE_TYPES,
  anchorForPoint,
  footprintRect,
  rectOfBuilt,
  staticPlacement,
  wallLine,
} from '@siege/shared';
import { checkPlacement } from '../structures/build';
import { newWorld } from './helpers';

describe('shared static placement (client ghost) agrees with the sim (TECH_PLAN §5.2, §11.4)', () => {
  it('on an empty world, the static check gives the same answer as checkPlacement', () => {
    const w = newWorld();
    let compared = 0;
    let valid = 0;
    for (const type of BUILT_STRUCTURE_TYPES) {
      for (let z = 80; z < 180; z += 3) {
        for (let x = 64; x < 178; x += 3) {
          for (const rot of [0, 1]) {
            const a = checkPlacement(w, type, x, z, rot);
            const b = staticPlacement(w.map, type, x, z, rot);
            // The sim also rejects cells blocked by map walls ('blocked' / 'occupied').
            if (
              !a.ok &&
              (a.reason === 'blocked' || a.reason === 'occupied' || a.reason === 'units')
            )
              continue;
            compared++;
            if (a.ok) valid++;
            expect([type, x, z, rot, b.ok]).toEqual([type, x, z, rot, a.ok]);
            if (a.ok && b.ok) expect(b.layer).toBe(a.layer);
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(5000);
    expect(valid).toBeGreaterThan(500);
  });

  it('anchors centre the footprint; rectOfBuilt inverts the placement', () => {
    for (const type of BUILT_STRUCTURE_TYPES) {
      for (const rot of [0, 1, 2, 3]) {
        const a = anchorForPoint(type, 120.3, 140.7, rot);
        const r = footprintRect(type, a.x, a.z, rot);
        const cx = (r.x0 + r.x1) / 2;
        const cz = (r.z0 + r.z1) / 2;
        expect(Math.abs(cx - 120.3)).toBeLessThanOrEqual(1);
        expect(rectOfBuilt(type, cx, cz, (rot * Math.PI) / 2)).toEqual(r);
      }
    }
  });

  it('wall drag-line: pieces along the dominant axis, 2 m apart', () => {
    const l = wallLine('woodWall', { x: 160, z: 112 }, { x: 170.2, z: 113 });
    expect(l.rot).toBe(0);
    expect(l.cells).toHaveLength(6);
    expect(l.cells[1]!.x - l.cells[0]!.x).toBe(2);
    const v = wallLine('stoneWall', { x: 160, z: 140 }, { x: 160.5, z: 131 });
    expect(v.rot).toBe(1);
    expect(v.cells[1]!.z - v.cells[0]!.z).toBe(-2);
    expect(wallLine('woodWall', { x: 1, z: 1 }, { x: 1, z: 1 }).cells).toHaveLength(1);
  });
});
