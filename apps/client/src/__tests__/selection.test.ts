import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { boxSelect, mergeSelection, nearestOnScreen, projectToScreen } from '../game/selection';

function camera(): { m: Matrix4; cam: PerspectiveCamera } {
  const cam = new PerspectiveCamera(50, 1600 / 900, 0.5, 1200);
  cam.position.set(100, 60, 150);
  cam.lookAt(100, 0, 110);
  cam.updateMatrixWorld();
  const m = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  return { m, cam };
}

describe('box-selection projection (P7-1)', () => {
  it('matches Three.js Vector3.project', () => {
    const { m, cam } = camera();
    for (const [x, y, z] of [
      [100, 0, 110],
      [90, 2, 120],
      [130, 0, 95],
    ] as const) {
      const p = projectToScreen(m.elements, x, y, z, 1600, 900)!;
      const v = new Vector3(x, y, z).project(cam);
      expect(p.x).toBeCloseTo(((v.x + 1) / 2) * 1600, 6);
      expect(p.y).toBeCloseTo(((1 - v.y) / 2) * 900, 6);
    }
    // The look-at point is the screen centre.
    const c = projectToScreen(m.elements, 100, 0, 110, 1600, 900)!;
    expect(c.x).toBeCloseTo(800, 3);
    expect(c.y).toBeCloseTo(450, 3);
  });

  it('points behind the camera are not projected', () => {
    const { m } = camera();
    expect(projectToScreen(m.elements, 100, 60, 400, 1600, 900)).toBeNull();
  });

  it('selects the items inside the box in any drag direction', () => {
    const { m } = camera();
    const items = [
      { id: 1, x: 100, y: 0, z: 110 }, // centre
      { id: 2, x: 101, y: 0, z: 111 }, // near centre
      { id: 3, x: 140, y: 0, z: 110 }, // far right
      { id: 4, x: 100, y: 0, z: 400 }, // behind the camera
    ];
    const box = { x0: 900, y0: 550, x1: 700, y1: 350 };
    expect(boxSelect(items, m.elements, 1600, 900, box).sort()).toEqual([1, 2]);
    expect(
      boxSelect(items, m.elements, 1600, 900, { x0: 0, y0: 0, x1: 1600, y1: 900 }).sort(),
    ).toEqual([1, 2, 3]);
    expect(nearestOnScreen(items, m.elements, 1600, 900, 801, 451, 18)).toBe(1);
    expect(nearestOnScreen(items, m.elements, 1600, 900, 10, 10, 18)).toBeNull();
  });

  it('shift adds, a plain pick replaces, shift-click toggles', () => {
    const cur = new Set([1, 2]);
    expect([...mergeSelection(cur, [3], false)]).toEqual([3]);
    expect([...mergeSelection(cur, [3], true)].sort()).toEqual([1, 2, 3]);
    expect([...mergeSelection(cur, [2], true, true)]).toEqual([1]);
  });
});
