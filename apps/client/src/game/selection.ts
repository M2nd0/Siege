/**
 * Selection math (TECH_PLAN §11.4, P7-1): projecting world points to the screen with a
 * view-projection matrix and box selection. No DOM, so it is unit-testable.
 */

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Pickable {
  id: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Projects a world point with a column-major 4×4 view-projection matrix (Three.js
 * `Matrix4.elements` order) to CSS pixels. Returns null behind the camera.
 */
export function projectToScreen(
  m: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (cw <= 1e-6) return null;
  const nx = cx / cw;
  const ny = cy / cw;
  return { x: ((nx + 1) / 2) * width, y: ((1 - ny) / 2) * height };
}

export function normRect(r: ScreenRect): ScreenRect {
  return {
    x0: Math.min(r.x0, r.x1),
    y0: Math.min(r.y0, r.y1),
    x1: Math.max(r.x0, r.x1),
    y1: Math.max(r.y0, r.y1),
  };
}

/** Ids whose projected position lies inside the screen rectangle. */
export function boxSelect(
  items: readonly Pickable[],
  viewProj: ArrayLike<number>,
  width: number,
  height: number,
  rect: ScreenRect,
): number[] {
  const r = normRect(rect);
  const out: number[] = [];
  for (const it of items) {
    const p = projectToScreen(viewProj, it.x, it.y, it.z, width, height);
    if (p && p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1) out.push(it.id);
  }
  return out;
}

/** Nearest item to a screen point within `radius` px. */
export function nearestOnScreen(
  items: readonly Pickable[],
  viewProj: ArrayLike<number>,
  width: number,
  height: number,
  sx: number,
  sy: number,
  radius: number,
): number | null {
  let best: number | null = null;
  let bestD = radius;
  for (const it of items) {
    const p = projectToScreen(viewProj, it.x, it.y, it.z, width, height);
    if (!p) continue;
    const d = Math.hypot(p.x - sx, p.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = it.id;
    }
  }
  return best;
}

/** Merges a new pick into the selection: Shift adds (toggling a single click), else replaces. */
export function mergeSelection(
  current: ReadonlySet<number>,
  picked: readonly number[],
  shift: boolean,
  toggle = false,
): Set<number> {
  if (!shift) return new Set(picked);
  const next = new Set(current);
  for (const id of picked) {
    if (toggle && next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}
