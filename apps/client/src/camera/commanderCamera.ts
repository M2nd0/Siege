/**
 * Commander camera state (TECH_PLAN §11.4): a target point on the map, a height (zoom) and a
 * yaw; the pitch is fixed. Pure math, no Three.js, so it is unit-testable.
 */
import { CAMERA, clamp } from '@siege/shared';

export interface CamState {
  /** Point the camera looks at (m). */
  x: number;
  z: number;
  /** Camera height above the target (m), the zoom. */
  height: number;
  /** Rotation around the vertical axis; 0 = looking towards −Z (north). */
  yaw: number;
}

export interface CamPose {
  pos: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
}

const PITCH = (CAMERA.pitchDeg * Math.PI) / 180;

export function clampCam(s: CamState, mapSize: number): CamState {
  return {
    x: clamp(s.x, 0, mapSize),
    z: clamp(s.z, 0, mapSize),
    height: clamp(s.height, CAMERA.minHeight, CAMERA.maxHeight),
    yaw: s.yaw,
  };
}

/** Forward (on the ground plane) and right unit vectors for a yaw. */
export function camAxes(yaw: number): { fx: number; fz: number; rx: number; rz: number } {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  return { fx, fz, rx: -fz, rz: fx };
}

/** Pans by `forward`/`right` metres in camera space, then clamps. */
export function panCam(s: CamState, right: number, forward: number, mapSize: number): CamState {
  const a = camAxes(s.yaw);
  return clampCam(
    { ...s, x: s.x + a.rx * right + a.fx * forward, z: s.z + a.rz * right + a.fz * forward },
    mapSize,
  );
}

/** Zooms by wheel notches (positive = out). */
export function zoomCam(s: CamState, notches: number, mapSize: number): CamState {
  return clampCam({ ...s, height: s.height * Math.pow(1 + CAMERA.zoomStep, notches) }, mapSize);
}

export function rotateCam(s: CamState, dYaw: number): CamState {
  return { ...s, yaw: s.yaw + dYaw };
}

/** Keyboard/edge pan speed (m/s) at the current height. */
export function panSpeed(s: CamState): number {
  return (CAMERA.panSpeed * s.height) / 60;
}

/** World-space camera position and look-at point; `groundY` is the terrain under the target. */
export function camPose(s: CamState, groundY = 0): CamPose {
  const back = s.height / Math.tan(PITCH);
  const a = camAxes(s.yaw);
  return {
    pos: { x: s.x - a.fx * back, y: groundY + s.height, z: s.z - a.fz * back },
    target: { x: s.x, y: groundY, z: s.z },
  };
}

export function initialCam(x: number, z: number): CamState {
  return { x, z, height: CAMERA.startHeight, yaw: 0 };
}
