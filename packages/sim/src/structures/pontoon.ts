import { PONTOON, UNIT_STATS } from '@siege/shared';
import type { StructureEntity, UnitEntity } from '../world/entities';
import { TerrainFlag } from '../nav/grid';
import type { World } from '../world/world';
import { createStructure, destroyStructure } from './structures';

/**
 * Pontoon bridge (DECISIONS 2026-12-11). A pontooner that is idle within `PONTOON.reach` of the
 * moat, or is ordered to move into the water, is used up and lays a bridge `PONTOON.lanes` cells
 * wide across the moat. The moat cells under it become ordinary ground (all units can cross,
 * flow fields re-route at once) until it sinks (`PONTOON.seconds`) or DEF destroys it.
 */

const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const MAX_RUN = 12;

/** True when the pontooner wants to build a bridge now (idle, or sent into the water). */
function wantsToDeploy(world: World, u: UnitEntity): boolean {
  if (u.waveId !== 0) return false;
  const o = u.orders[0];
  if (!o) return u.move.mode === 'idle' || u.move.mode === 'arrived' || u.move.mode === 'hold';
  if ((o.kind === 'move' || o.kind === 'fight') && o.layer === 0) {
    return world.nav.isMoat(world.nav.nodeAt(0, o.x, o.z));
  }
  return false;
}

/** Cells of the bridge in front of a pontooner, or null when there is nothing to bridge. */
function planBridge(world: World, u: UnitEntity): number[] | null {
  const nav = world.nav;
  const N = nav.size;
  const ux = Math.floor(u.pos.x);
  const uz = Math.floor(u.pos.z);
  const r = Math.ceil(PONTOON.reach) + 1;
  let best = -1;
  let bestD = Infinity;
  for (let z = uz - r; z <= uz + r; z++) {
    for (let x = ux - r; x <= ux + r; x++) {
      if (x < 0 || z < 0 || x >= N || z >= N || !nav.isMoat(z * N + x)) continue;
      const d = Math.hypot(x + 0.5 - u.pos.x, z + 0.5 - u.pos.z);
      if (d < bestD) {
        bestD = d;
        best = z * N + x;
      }
    }
  }
  if (best < 0 || bestD > PONTOON.reach + 0.7) return null;
  const mx = best % N;
  const mz = Math.floor(best / N);
  const moatAt = (x: number, z: number): boolean =>
    x >= 0 && z >= 0 && x < N && z < N && nav.isMoat(z * N + x);
  // Crossing direction: starts on a shore cell and has the shortest run of water.
  let dir: readonly [number, number] | null = null;
  let bestRun = Infinity;
  for (const d of DIRS) {
    if (moatAt(mx - d[0], mz - d[1])) continue;
    let run = 0;
    while (run <= MAX_RUN && moatAt(mx + d[0] * run, mz + d[1] * run)) run++;
    if (run >= 1 && run <= MAX_RUN && run < bestRun) {
      bestRun = run;
      dir = d;
    }
  }
  if (!dir) return null;
  const half = (PONTOON.lanes - 1) / 2;
  const cells: number[] = [];
  for (let k = -half; k <= half; k++) {
    const sx = mx + -dir[1] * k;
    const sz = mz + dir[0] * k;
    if (moatAt(sx - dir[0], sz - dir[1])) continue; // lane does not start at the shore
    for (let i = 0; i <= MAX_RUN && moatAt(sx + dir[0] * i, sz + dir[1] * i); i++) {
      const c = (sz + dir[1] * i) * N + (sx + dir[0] * i);
      if (nav.walkable[c] === 1) cells.push(c);
    }
  }
  return cells.length > 0 ? cells : null;
}

function activePontoons(world: World): number {
  let n = 0;
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.type === 'pontoon' && e.alive) n++;
  }
  return n;
}

function layBridge(world: World, u: UnitEntity, cells: number[]): void {
  const N = world.nav.size;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const c of cells) {
    const x = c % N;
    const z = Math.floor(c / N);
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x + 1);
    z1 = Math.max(z1, z + 1);
  }
  createStructure(world, 'pontoon', u.side, cells, { x0, z0, x1, z1 });
  for (const c of cells) world.nav.terrain[c]! &= ~TerrainFlag.MOAT;
  world.nav.terrainChanged();
  // The pontooner is used up: it is the bridge.
  u.alive = false;
  u.orders.length = 0;
}

/** Deploys pontoons and sinks the expired ones. Runs before orders and movement. */
export function updatePontoons(world: World): void {
  let max = -1;
  for (const u of world.units) {
    if (!u.alive || u.type !== 'pontooner' || u.layer !== 0 || u.underground || u.move.link)
      continue;
    if (!wantsToDeploy(world, u)) continue;
    if (max < 0) max = PONTOON.maxActive - activePontoons(world);
    if (max <= 0) break;
    const cells = planBridge(world, u);
    if (!cells) continue;
    layBridge(world, u, cells);
    max--;
  }
  // Heavy units (siege machines, troll) sink a bridge they drive onto.
  const N = world.nav.size;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.type !== 'pontoon' || !e.alive) continue;
    const bridge = e as StructureEntity;
    const cells = new Set(bridge.cells);
    const heavy = world.units.some(
      (u) =>
        u.alive &&
        u.layer === 0 &&
        UNIT_STATS[u.type].size !== 'infantry' &&
        cells.has(Math.floor(u.pos.z) * N + Math.floor(u.pos.x)),
    );
    if (heavy) destroyStructure(world, bridge, null, 'other');
  }
}
