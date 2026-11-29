import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';

/**
 * Pushes a unit's circle out of every cell that is blocked for it (unwalkable on its layer,
 * or a structure that blocks its side). Units slide along walls (TECH_PLAN §5.3).
 */
export function resolveStatic(world: World, u: UnitEntity): void {
  const nav = world.nav;
  const N = nav.size;
  const r = u.radius;
  const off = u.layer * nav.n;
  let x = u.pos.x;
  let z = u.pos.z;
  const cx0 = Math.floor(x - r);
  const cx1 = Math.floor(x + r);
  const cz0 = Math.floor(z - r);
  const cz1 = Math.floor(z + r);
  for (let cz = cz0; cz <= cz1; cz++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cz < 0 || cx >= N || cz >= N) continue;
      if (nav.isOpen(off + cz * N + cx, u.side)) continue;
      const qx = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
      const qz = z < cz ? cz : z > cz + 1 ? cz + 1 : z;
      const dx = x - qx;
      const dz = z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const k = (r - d) / d;
        x += dx * k;
        z += dz * k;
      } else {
        // Centre inside the cell: leave through the nearest face.
        const l = x - cx;
        const rr = cx + 1 - x;
        const t = z - cz;
        const b = cz + 1 - z;
        const m = Math.min(l, rr, t, b);
        if (m === l) x = cx - r;
        else if (m === rr) x = cx + 1 + r;
        else if (m === t) z = cz - r;
        else z = cz + 1 + r;
      }
    }
  }
  u.pos.x = x < r ? r : x > N - r ? N - r : x;
  u.pos.z = z < r ? r : z > N - r ? N - r : z;
}

/** One pass of pairwise circle separation using the spatial hash (mass ∝ radius²). */
export function separate(world: World): void {
  const units = world.units;
  const grid = world.grid;
  for (let i = 0; i < units.length; i++) {
    const a = units[i]!;
    if (!a.alive || a.move.link) continue;
    grid.query(a.pos.x, a.pos.z, a.radius + 3.5, (j, b) => {
      if (j <= i || !b.alive || b.move.link || b.layer !== a.layer) return;
      const minD = a.radius + b.radius;
      let dx = a.pos.x - b.pos.x;
      let dz = a.pos.z - b.pos.z;
      let d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) return;
      if (d2 < 1e-12) {
        const ang = world.rng.next() * Math.PI * 2;
        dx = Math.cos(ang) * 1e-3;
        dz = Math.sin(ang) * 1e-3;
        d2 = dx * dx + dz * dz;
      }
      const d = Math.sqrt(d2);
      const overlap = minD - d;
      const ma = a.radius * a.radius;
      const mb = b.radius * b.radius;
      const wa = mb / (ma + mb);
      const nx = dx / d;
      const nz = dz / d;
      a.pos.x += nx * overlap * wa;
      a.pos.z += nz * overlap * wa;
      b.pos.x -= nx * overlap * (1 - wa);
      b.pos.z -= nz * overlap * (1 - wa);
    });
  }
  // Heroes push friendly units aside and are not moved by them. Enemy units are obstacles for
  // the hero capsule instead (hero controller), so a hero cannot shove through an enemy line.
  for (const h of world.heroList) {
    if (!h.alive || h.body.climb) continue;
    grid.query(h.pos.x, h.pos.z, h.radius + 3.5, (_j, u) => {
      if (!u.alive || u.side !== h.side || u.move.link || u.layer !== h.layer) return;
      const minD = h.radius + u.radius;
      let dx = u.pos.x - h.pos.x;
      let dz = u.pos.z - h.pos.z;
      let d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) return;
      if (d2 < 1e-12) {
        const ang = world.rng.next() * Math.PI * 2;
        dx = Math.cos(ang) * 1e-3;
        dz = Math.sin(ang) * 1e-3;
        d2 = dx * dx + dz * dz;
      }
      const d = Math.sqrt(d2);
      u.pos.x = h.pos.x + (dx / d) * minD;
      u.pos.z = h.pos.z + (dz / d) * minD;
    });
  }
}
