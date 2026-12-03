import { FORMATION, UNIT_ROLE, type FormationSpec, type Side } from '@siege/shared';
import type { GoalPlan, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { discOpen, labelNear, nearestInComponent, type GroupPlan } from './groupOrder';

interface P {
  x: number;
  z: number;
}

const ROLE_RANK = { melee: 0, ranged: 1, siege: 2, support: 2 } as const;

/** Front-to-back order key: role first, then the unit's current left-right place along the line. */
interface Entry {
  u: UnitEntity;
  role: number;
  t: number;
}

/**
 * Slot offsets of a formation, front first. `line`: ranks of up to `cap` units across the
 * dragged line (F1, F3); `column`: 2 abreast, as many ranks as needed (F5); `box`: a square
 * block filled from the outside in (F5). Offsets are (lateral along the line, depth behind it).
 */
function layout(
  preset: 'line' | 'column' | 'box',
  n: number,
  len: number,
  s: number,
): { lat: number; back: number; rank: number }[] {
  const out: { lat: number; back: number; rank: number }[] = [];
  if (preset === 'box') {
    const k = Math.max(1, Math.ceil(Math.sqrt(n)));
    const cells: { lat: number; back: number; ring: number; a: number }[] = [];
    const c = (k - 1) / 2;
    for (let i = 0; i < k; i++)
      for (let j = 0; j < k; j++) {
        const lat = (i - c) * s;
        const back = (j - c) * s;
        cells.push({
          lat,
          back,
          ring: Math.max(Math.abs(i - c), Math.abs(j - c)),
          a: Math.atan2(back, lat),
        });
      }
    // Outer ring first (melee), centre last (siege / support).
    cells.sort((p, q) => q.ring - p.ring || p.a - q.a);
    for (let i = 0; i < n; i++) out.push({ lat: cells[i]!.lat, back: cells[i]!.back, rank: 0 });
    return out;
  }
  let cap: number;
  let width: number;
  if (preset === 'column') {
    cap = FORMATION.columnWidth;
    width = (cap - 1) * s;
  } else {
    cap = Math.max(1, Math.floor(len / s) + 1);
    // F3: extra ranks behind, at most maxRanks; a longer group widens the line instead.
    if (Math.ceil(n / cap) > FORMATION.maxRanks) cap = Math.ceil(n / FORMATION.maxRanks);
    width = Math.max(len, (cap - 1) * s);
  }
  const ranks = Math.ceil(n / cap);
  // One rank spreads over the whole line; several ranks use the slot step of a full rank.
  const step =
    preset === 'column'
      ? s
      : ranks === 1
        ? n > 1
          ? width / (n - 1)
          : 0
        : cap > 1
          ? width / (cap - 1)
          : 0;
  for (let r = 0; r < ranks; r++) {
    const m = Math.min(cap, n - r * cap);
    for (let i = 0; i < m; i++) out.push({ lat: (i - (m - 1) / 2) * step, back: r * s, rank: r });
  }
  return out;
}

/** F7: the nearest open spot (disc fits, same component) around a slot that is not walkable. */
function snap(world: World, side: Side, label: number, x: number, z: number, r: number): P {
  if (discOpen(world, side, label, x, z, r)) return { x, z };
  let best: P | null = null;
  let bd = Infinity;
  for (let dz = -FORMATION.snapRadius; dz <= FORMATION.snapRadius; dz++)
    for (let dx = -FORMATION.snapRadius; dx <= FORMATION.snapRadius; dx++) {
      const px = Math.floor(x) + dx + 0.5;
      const pz = Math.floor(z) + dz + 0.5;
      const d = (px - x) ** 2 + (pz - z) ** 2;
      if (d >= bd || !discOpen(world, side, label, px, pz, r)) continue;
      bd = d;
      best = { x: px, z: pz };
    }
  if (best) return best;
  const N = world.nav.size;
  const c = nearestInComponent(world, side, label, x, z);
  return c < 0 ? { x, z } : { x: (c % N) + 0.5, z: Math.floor(c / N) + 0.5 };
}

/**
 * Server-side formation slots (UNIT_CONTROL v1.2 F1–F7): every unit gets its own slot on the
 * dragged line; melee in front, ranged behind, siege / support last; inside a role the units
 * keep their current left-right order, so paths do not cross. Slots on blocked ground move to
 * the nearest walkable spot (F7), the order is never refused. Each unit's flow field leads to
 * its own slot (F4); the group walks at its slowest unit's speed unless `fullSpeed`.
 */
export function planFormation(
  world: World,
  units: readonly UnitEntity[],
  f: FormationSpec,
  opts: { fullSpeed?: boolean } = {},
): GroupPlan {
  const sorted = units.filter((u) => u.alive && !u.underground).sort((a, b) => a.id - b.id);
  const mx = (f.p0.x + f.p1.x) / 2;
  const mz = (f.p0.z + f.p1.z) / 2;
  const result: GroupPlan = {
    plans: new Map(),
    fallback: [],
    approx: false,
    point: { x: mx, z: mz },
  };
  const N = world.nav.size;
  let dx = f.p1.x - f.p0.x;
  let dz = f.p1.z - f.p0.z;
  const len = Math.hypot(dx, dz);
  const buckets = new Map<string, { side: Side; label: number; us: UnitEntity[] }>();
  for (const u of sorted) {
    if (u.layer !== 0 || u.move.link) {
      result.fallback.push(u);
      continue;
    }
    const { label } = labelNear(world, u.side, u.pos.x, u.pos.z);
    const key = `${u.side}:${label}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { side: u.side, label, us: [] }));
    b.us.push(u);
  }
  if (len < 1e-6) {
    // Degenerate drag: face away from where the group stands.
    let cx = 0;
    let cz = 0;
    for (const u of sorted) {
      cx += u.pos.x;
      cz += u.pos.z;
    }
    const k = Math.max(1, sorted.length);
    dx = -(mz - cz / k);
    dz = mx - cx / k;
  }
  const dl = Math.hypot(dx, dz) || 1;
  const ux = dx / dl; // along the line
  const uz = dz / dl;
  const fx = uz; // front: left of the drag direction seen from above
  const fz = -ux;
  const preset = f.preset ?? 'line';
  for (const b of buckets.values()) {
    const { side, label, us } = b;
    const comps = world.navq.components(side);
    const mid =
      Math.min(N - 1, Math.max(0, Math.floor(mz))) * N +
      Math.min(N - 1, Math.max(0, Math.floor(mx)));
    if (label === 0 || comps[mid] !== label) result.approx = true;
    let rmax = 0;
    let minSpeed = Infinity;
    for (const u of us) {
      rmax = Math.max(rmax, u.radius);
      minSpeed = Math.min(minSpeed, u.speed);
    }
    const s = 2 * rmax * FORMATION.spacing;
    const slots = layout(preset, us.length, len, s);
    const entries: Entry[] = us.map((u) => ({
      u,
      role: ROLE_RANK[UNIT_ROLE[u.type]],
      t: (u.pos.x - mx) * ux + (u.pos.z - mz) * uz,
    }));
    // Role decides which slots a unit may take (melee the first ones); inside a role the units
    // are matched to those slots left to right, so they do not cross each other.
    const placed: { e: Entry; slot: (typeof slots)[number] }[] = [];
    let at = 0;
    for (const role of [0, 1, 2]) {
      const group = entries.filter((e) => e.role === role);
      const mine = slots.slice(at, at + group.length);
      at += group.length;
      mine.sort((p, q) => p.lat - q.lat || p.rank - q.rank);
      group.sort((p, q) => p.t - q.t || p.u.id - q.u.id);
      group.forEach((e, i) => placed.push({ e, slot: mine[i]! }));
    }
    for (const x of placed) {
      const px = mx + ux * x.slot.lat - fx * x.slot.back;
      const pz = mz + uz * x.slot.lat - fz * x.slot.back;
      const spot = snap(world, side, label, px, pz, x.e.u.radius);
      const cx = Math.min(N - 1, Math.max(0, Math.floor(spot.x)));
      const cz = Math.min(N - 1, Math.max(0, Math.floor(spot.z)));
      const plan: GoalPlan = {
        cell: cz * N + cx,
        sx: spot.x,
        sz: spot.z,
        speedCap: opts.fullSpeed ? 0 : f.keep === false ? 0 : minSpeed,
        approx: false,
      };
      result.plans.set(x.e.u.id, plan);
    }
    if (label === 0) for (const u of us) result.plans.set(u.id, null);
  }
  return result;
}
