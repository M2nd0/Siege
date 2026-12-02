/**
 * Placement of wall-like map structures (TECH_PLAN §5.2, §11.3): which way a segment faces and
 * how its model is laid along the sim footprint. Pure maths, unit-tested.
 */
export type WallSide = 'north' | 'south' | 'east' | 'west';

/** Yaw that turns the model's +Z face outward (rotation.y maps +Z to (sin θ, cos θ)). */
export const SIDE_YAW: Record<WallSide, number> = {
  south: 0,
  east: Math.PI / 2,
  north: Math.PI,
  west: -Math.PI / 2,
};

/**
 * The ring side of a map wall / gate: from its map key (`outer_east_3`), else (gates, whose
 * key has no side) from the direction away from the castle centre.
 */
export function wallSide(
  key: string,
  cx: number,
  cz: number,
  center: { x: number; z: number },
): WallSide {
  const m = /_(north|south|east|west)_/.exec(key);
  if (m) return m[1] as WallSide;
  const dx = cx - center.x;
  const dz = cz - center.z;
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 'east' : 'west';
  return dz > 0 ? 'south' : 'north';
}

/**
 * Model-space target size for a wall model facing `yaw`: `len` runs along the wall (model X),
 * `thick` across it (model Z). The footprint is w (world X) × d (world Z).
 */
export function wallExtent(
  yaw: number,
  w: number,
  d: number,
): { len: number; thick: number; turned: boolean } {
  const turned = Math.abs(Math.sin(yaw)) > 0.5;
  return turned ? { len: d, thick: w, turned } : { len: w, thick: d, turned };
}
