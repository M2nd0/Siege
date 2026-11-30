import { describe, expect, it } from 'vitest';
import { CAMERA } from '@siege/shared';
import { camPose, clampCam, panCam, zoomCam } from '../camera/commanderCamera';

describe('commander camera (TECH_PLAN §11.4)', () => {
  it('clamps the target to the map and the height to 20–120 m', () => {
    const c = clampCam({ x: -50, z: 400, height: 500, yaw: 0 }, 256);
    expect(c).toEqual({ x: 0, z: 256, height: CAMERA.maxHeight, yaw: 0 });
    expect(clampCam({ x: 10, z: 10, height: 1, yaw: 0 }, 256).height).toBe(CAMERA.minHeight);
  });

  it('pans in camera space and stays clamped', () => {
    const s = { x: 128, z: 128, height: 60, yaw: 0 };
    // yaw 0: forward = −Z, right = +X.
    const f = panCam(s, 0, 10, 256);
    expect(f.x).toBeCloseTo(128);
    expect(f.z).toBeCloseTo(118);
    const r = panCam(s, 10, 0, 256);
    expect(r.x).toBeCloseTo(138);
    const far = panCam(s, 1000, 0, 256);
    expect(far.x).toBe(256);
    const rot = panCam({ ...s, yaw: Math.PI / 2 }, 0, 10, 256);
    expect(rot.x).toBeCloseTo(118);
  });

  it('zooms within the limits', () => {
    let s = { x: 128, z: 128, height: 60, yaw: 0 };
    for (let i = 0; i < 50; i++) s = zoomCam(s, 1, 256);
    expect(s.height).toBe(CAMERA.maxHeight);
    for (let i = 0; i < 50; i++) s = zoomCam(s, -1, 256);
    expect(s.height).toBe(CAMERA.minHeight);
  });

  it('looks down at 55° from behind the target', () => {
    const p = camPose({ x: 100, z: 100, height: 50, yaw: 0 });
    const dz = p.pos.z - p.target.z;
    expect(p.pos.y).toBe(50);
    expect((Math.atan2(50, dz) * 180) / Math.PI).toBeCloseTo(CAMERA.pitchDeg);
    expect(p.pos.x).toBeCloseTo(100);
  });
});
