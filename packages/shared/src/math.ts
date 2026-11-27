/** Math helpers. Units: meters, radians. Map plane is X/Z, Y up (TECH_PLAN §4). */

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const TAU = Math.PI * 2;

export const vec2 = (x = 0, z = 0): Vec2 => ({ x, z });
export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const v2add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, z: a.z + b.z });
export const v2sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });
export const v2scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, z: a.z * s });
export const v2dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.z * b.z;
export const v2lenSq = (a: Vec2): number => a.x * a.x + a.z * a.z;
export const v2len = (a: Vec2): number => Math.sqrt(v2lenSq(a));
export const v2distSq = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
};
export const v2dist = (a: Vec2, b: Vec2): number => Math.sqrt(v2distSq(a, b));
export function v2normalize(a: Vec2): Vec2 {
  const l = v2len(a);
  return l > 1e-9 ? { x: a.x / l, z: a.z / l } : { x: 0, z: 0 };
}
export const v2lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  z: a.z + (b.z - a.z) * t,
});

export const v3add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const v3sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const v3scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const v3dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const v3len = (a: Vec3): number => Math.sqrt(v3dot(a, a));
export const v3dist = (a: Vec3, b: Vec3): number => v3len(v3sub(a, b));
export function v3normalize(a: Vec3): Vec3 {
  const l = v3len(a);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
}

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Wraps an angle to the range (-PI, PI]. */
export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % TAU;
  if (r < 0) r += TAU;
  r -= Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

/** Signed shortest-arc difference `to - from`, in (-PI, PI]. */
export const angleDiff = (from: number, to: number): number => wrapAngle(to - from);

/** Interpolates angles along the shortest arc (used for yaw interpolation, TECH_PLAN §8.4). */
export const lerpAngle = (from: number, to: number, t: number): number =>
  wrapAngle(from + angleDiff(from, to) * t);

/** Yaw (radians) of a direction on the X/Z plane; 0 = +Z (south), PI/2 = +X (east). */
export const yawOf = (dir: Vec2): number => Math.atan2(dir.x, dir.z);
export const dirFromYaw = (yaw: number): Vec2 => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
