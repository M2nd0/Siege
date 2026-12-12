/**
 * Render-side smoothing (UNIT_CONTROL v1.2 K5): a per-unit critically damped filter on top of
 * the snapshot interpolation (corrections glide, jumps above `snapDistM` snap) and a facing that
 * turns at the unit's `turnRate`. Pure maths, no three.js.
 */
import { CLIENT } from '@siege/shared';

export interface SmoothState {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Shortest signed angle from `a` to `b` (rad, −π..π). */
export function angleDiff(a: number, b: number): number {
  const TAU = Math.PI * 2;
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

/** Turns `cur` toward `target` by at most `maxStep` rad along the shortest arc. */
export function turnToward(cur: number, target: number, maxStep: number): number {
  const d = angleDiff(cur, target);
  return Math.abs(d) <= maxStep ? target : cur + Math.sign(d) * maxStep;
}

/**
 * One critically damped step (Unity `SmoothDamp` form) of `s` toward (tx, tz) over `dt` seconds.
 * A target farther than `snap` metres away replaces the state at once. Returns true on a snap.
 */
export function smoothStep(
  s: SmoothState,
  tx: number,
  tz: number,
  dt: number,
  smoothTime: number = CLIENT.smoothTimeS,
  snap: number = CLIENT.snapDistM,
): boolean {
  if (dt <= 0) return false;
  if (Math.hypot(tx - s.x, tz - s.z) > snap) {
    s.x = tx;
    s.z = tz;
    s.vx = s.vz = 0;
    return true;
  }
  const omega = 2 / Math.max(1e-3, smoothTime);
  const k = omega * dt;
  const exp = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const step = (cur: number, target: number, vel: number): [number, number] => {
    const change = cur - target;
    const temp = (vel + omega * change) * dt;
    const nv = (vel - omega * temp) * exp;
    return [target + (change + temp) * exp, nv];
  };
  [s.x, s.vx] = step(s.x, tx, s.vx);
  [s.z, s.vz] = step(s.z, tz, s.vz);
  return false;
}
