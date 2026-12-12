import { MOVEMENT, type Side } from '@siege/shared';
import type { GoalPlan, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { orderMove } from './orders';

export interface GroupMoveOptions {
  /** Attack-move: engage enemies met on the way, then resume. */
  engage?: boolean;
  /** Disable group speed matching (M7). Default: the group walks at its slowest unit's speed. */
  fullSpeed?: boolean;
}

export interface GroupMoveResult {
  /** Units that received the order. */
  moved: number;
  ordered: UnitEntity[];
  /** At least one unit's target was not reachable and was moved to the nearest reachable point. */
  approx: boolean;
  /** Where the (first) group's marker belongs: the resolved point. */
  point: { x: number; z: number };
}

function resetGoalMove(u: UnitEntity): void {
  const m = u.move;
  m.path = null;
  m.pathIdx = 0;
  m.route = null;
  m.obstructionId = 0;
  m.link = null;
}

/** Component label of the open cell at (x, z) or of the nearest open cell within 3 m. */
export function labelNear(
  world: World,
  side: Side,
  x: number,
  z: number,
): { label: number; cell: number } {
  const nav = world.nav;
  const comps = world.navq.components(side);
  const N = nav.size;
  const cx = Math.min(N - 1, Math.max(0, Math.floor(x)));
  const cz = Math.min(N - 1, Math.max(0, Math.floor(z)));
  const c0 = cz * N + cx;
  if (comps[c0]) return { label: comps[c0]!, cell: c0 };
  let best = { label: 0, cell: c0 };
  let bestD = Infinity;
  for (let dz = -3; dz <= 3; dz++) {
    for (let dx = -3; dx <= 3; dx++) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const c = nz * N + nx;
      if (!comps[c]) continue;
      const d = (nx + 0.5 - x) ** 2 + (nz + 0.5 - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { label: comps[c]!, cell: c };
      }
    }
  }
  return best;
}

/** M6: the cell of component `label` nearest to (x, z); ties go to the lowest cell index. */
export function nearestInComponent(
  world: World,
  side: Side,
  label: number,
  x: number,
  z: number,
): number {
  const comps = world.navq.components(side);
  const N = world.nav.size;
  let best = -1;
  let bestD = Infinity;
  for (let c = 0; c < comps.length; c++) {
    if (comps[c] !== label) continue;
    const dx = (c % N) + 0.5 - x;
    const dz = Math.floor(c / N) + 0.5 - z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** True when a disc of radius r around (x, z) lies on open cells of component `label`. */
export function discOpen(
  world: World,
  side: Side,
  label: number,
  x: number,
  z: number,
  r: number,
): boolean {
  const comps = world.navq.components(side);
  const N = world.nav.size;
  const pts: [number, number][] = [
    [x, z],
    [x + r, z],
    [x - r, z],
    [x, z + r],
    [x, z - r],
  ];
  for (const [px, pz] of pts) {
    const cx = Math.floor(px);
    const cz = Math.floor(pz);
    if (cx < 0 || cz < 0 || cx >= N || cz >= N) return false;
    if (comps[cz * N + cx] !== label) return false;
  }
  return true;
}

/**
 * Hex-packed spots around (cx, cz), nearest first (M5): `count` spots on open ground of the
 * component, spacing 2 × r × `slotSpacing`. Deterministic.
 */
export function hexSpots(
  world: World,
  side: Side,
  label: number,
  cx: number,
  cz: number,
  count: number,
  r: number,
  skip?: (x: number, z: number) => boolean,
): { x: number; z: number }[] {
  const d = 2 * r * MOVEMENT.slotSpacing;
  const out: { x: number; z: number; k: number; a: number }[] = [];
  for (let ring = 0; ring <= MOVEMENT.slotMaxRings; ring++) {
    // Axial hex coordinates (q, rr) at hex distance `ring`.
    for (let q = -ring; q <= ring; q++) {
      for (let rr = -ring; rr <= ring; rr++) {
        const s = -q - rr;
        if (Math.max(Math.abs(q), Math.abs(rr), Math.abs(s)) !== ring) continue;
        const x = cx + d * (q + rr / 2);
        const z = cz + d * ((rr * Math.sqrt(3)) / 2);
        if (!discOpen(world, side, label, x, z, r)) continue;
        if (skip && skip(x, z)) continue;
        out.push({ x, z, k: (x - cx) ** 2 + (z - cz) ** 2, a: Math.atan2(z - cz, x - cx) });
      }
    }
    if (out.length >= count * 2) break;
  }
  out.sort((p, q) => p.k - q.k || p.a - q.a);
  return out.slice(0, count);
}

/** Result of `planGroupMove`: a prepared goal per unit, nothing is started yet. */
export interface GroupPlan {
  /** Per unit id: its slot and field cell; null = boxed in (nothing reachable). */
  plans: Map<number, GoalPlan | null>;
  /** Units that cannot use goal fields (other layer, on a link): single-unit A*. */
  fallback: UnitEntity[];
  approx: boolean;
  point: { x: number; z: number };
}

/**
 * Prepares a group move (M1, M5, M6, M7): resolves an unreachable target to the nearest
 * reachable point and gives every unit its own slot around it. Starts nothing.
 */
export function planGroupMove(
  world: World,
  units: readonly UnitEntity[],
  x: number,
  z: number,
  opts: GroupMoveOptions = {},
): GroupPlan {
  const sorted = units.filter((u) => u.alive && !u.underground).sort((a, b) => a.id - b.id);
  const result: GroupPlan = { plans: new Map(), fallback: [], approx: false, point: { x, z } };
  const buckets = new Map<string, { side: Side; label: number; us: UnitEntity[] }>();
  const N = world.nav.size;
  for (const u of sorted) {
    if (u.layer !== 0 || u.move.link) {
      result.fallback.push(u);
      continue;
    }
    const { label } = labelNear(world, u.side, u.pos.x, u.pos.z);
    const key = `${u.side}:${label}`;
    let b = buckets.get(key);
    if (!b) {
      b = { side: u.side, label, us: [] };
      buckets.set(key, b);
    }
    b.us.push(u);
  }
  let first = true;
  for (const b of buckets.values()) {
    const { side, label, us } = b;
    // M6: reachable goal cell of this component.
    const tx = Math.min(N - 1, Math.max(0, Math.floor(x)));
    const tz = Math.min(N - 1, Math.max(0, Math.floor(z)));
    const comps = world.navq.components(side);
    let goal = tz * N + tx;
    let cx = x;
    let cz = z;
    let approx = false;
    if (label === 0 || comps[goal] !== label) {
      approx = true;
      const g = label === 0 ? -1 : nearestInComponent(world, side, label, x, z);
      if (g < 0) {
        // Boxed in: nothing reachable, the order ends where the unit stands.
        result.approx = true;
        for (const u of us) result.plans.set(u.id, null);
        continue;
      }
      goal = g;
      cx = (g % N) + 0.5;
      cz = Math.floor(g / N) + 0.5;
    }
    if (first) {
      result.point = { x: cx, z: cz };
      first = false;
    }
    if (approx) result.approx = true;
    let rmax = 0;
    let minSpeed = Infinity;
    for (const u of us) {
      rmax = Math.max(rmax, u.radius);
      minSpeed = Math.min(minSpeed, u.speed);
    }
    const spots = hexSpots(world, side, label, cx, cz, us.length, rmax);
    while (spots.length < us.length) spots.push({ x: cx, z: cz });
    // Far units choose first and take the free slot nearest to them: slots fill from the
    // approach side, and paths cross less.
    const order = us
      .map((u) => ({ u, d: (u.pos.x - cx) ** 2 + (u.pos.z - cz) ** 2 }))
      .sort((p, q) => q.d - p.d || p.u.id - q.u.id);
    const taken = new Uint8Array(spots.length);
    for (const { u } of order) {
      let bi = -1;
      let bd = Infinity;
      for (let i = 0; i < spots.length; i++) {
        if (taken[i]) continue;
        const d = (spots[i]!.x - u.pos.x) ** 2 + (spots[i]!.z - u.pos.z) ** 2;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      taken[bi] = 1;
      result.plans.set(u.id, {
        cell: goal,
        sx: spots[bi]!.x,
        sz: spots[bi]!.z,
        speedCap: opts.fullSpeed ? 0 : minSpeed,
        approx,
      });
    }
  }
  return result;
}

/** Starts a prepared goal move on one unit (the shared field is built lazily, M1). */
export function startGoalMove(
  world: World,
  u: UnitEntity,
  plan: GoalPlan | null,
  engage: boolean,
): void {
  const m = u.move;
  resetGoalMove(u);
  if (!plan) {
    // Boxed in: nothing reachable, the order ends where the unit stands.
    m.mode = 'idle';
    m.goal = null;
    m.approx = true;
    m.ended = 'done';
    return;
  }
  m.mode = 'goal';
  m.engage = engage;
  m.approx = plan.approx;
  m.ended = null;
  m.goal = {
    cell: plan.cell,
    sx: plan.sx,
    sz: plan.sz,
    speedCap: plan.speedCap,
    startTick: world.tick,
    waitSince: -1,
    relocs: 0,
    ax: 0,
    az: 0,
    aimTick: -100,
  };
  m.prog.x = u.pos.x;
  m.prog.z = u.pos.z;
  m.prog.tick = world.tick;
  m.prog.fails = 0;
  m.prog.sideUntil = 0;
  m.prog.avoidUntil = 0;
  m.prog.ghostUntil = 0;
  if (!u.combat.forced) u.combat.targetId = 0;
}

/**
 * Group move / attack-move (UNIT_CONTROL v1.2 §3 Move/Fight, M1, M5, M6, M7): plans the group
 * and starts every unit at once on one shared goal-cell flow field at the speed of the
 * slowest. Units that are not on the ground layer fall back to the single-unit A* order
 * (layer changes only).
 */
export function orderGroupMove(
  world: World,
  units: readonly UnitEntity[],
  x: number,
  z: number,
  opts: GroupMoveOptions = {},
): GroupMoveResult {
  const plan = planGroupMove(world, units, x, z, opts);
  const result: GroupMoveResult = {
    moved: 0,
    ordered: [],
    approx: plan.approx,
    point: plan.point,
  };
  for (const u of plan.fallback) {
    if (orderMove(world, u, x, z, 0, opts.engage ?? false)) {
      result.moved++;
      result.ordered.push(u);
    }
  }
  for (const u of units.filter((v) => plan.plans.has(v.id)).sort((a, b) => a.id - b.id)) {
    const p = plan.plans.get(u.id)!;
    startGoalMove(world, u, p, opts.engage ?? false);
    if (!p) continue;
    result.moved++;
    result.ordered.push(u);
  }
  return result;
}
