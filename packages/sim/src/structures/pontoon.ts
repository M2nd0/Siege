import { PONTOON } from '@siege/shared';
import type { UnitEntity } from '../world/entities';
import { TerrainFlag } from '../nav/grid';
import type { World } from '../world/world';
import { orderMove } from '../units/orders';
import { createStructure } from './structures';

/**
 * Pontoon bridge (DECISIONS 2026-12-11, revised 2026-12-14). A pontooner that stands within
 * `PONTOON.reach` of the moat, or walks into the water on its path, is used up and lays a bridge
 * `PONTOON.lanes` cells wide across the moat. The moat cells under it become ordinary ground
 * (every unit may cross, flow fields re-route at once) until DEF destroys it. An idle pontooner
 * walks by itself to the nearest crossing within `PONTOON.seekRange`.
 */

const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const MAX_RUN = 12;

/** Next tick at which an idle pontooner may look for a crossing again. */
const nextSeekTick = new WeakMap<UnitEntity, number>();

/** True when the next step of the unit's movement path is moat water. */
function nextStepIsMoat(world: World, u: UnitEntity): boolean {
  const path = u.move.path;
  const next = path?.[u.move.pathIdx];
  return next !== undefined && world.nav.isMoat(next);
}

/**
 * True when the pontooner should try to deploy now: it is idle, or it walks into the water (its
 * order's target is moat, or the next step of its path is moat), so it lays the bridge before
 * it drowns.
 */
function wantsToDeploy(world: World, u: UnitEntity): boolean {
  // Wave pontooners (2026-12-14) lay the bridge when their route meets the water, but never
  // while idle: only the idle, non-wave pontooner walks to a crossing by itself.
  const o = u.orders[0];
  if (!o) {
    if (u.waveId === 0 && (u.move.mode === 'idle' || u.move.mode === 'arrived' || u.move.mode === 'hold'))
      return true;
    return nextStepIsMoat(world, u);
  }
  if ((o.kind === 'move' || o.kind === 'fight') && o.layer === 0) {
    const nav = world.nav;
    if (nav.isMoat(nav.nodeAt(0, o.x, o.z))) return true;
  }
  return nextStepIsMoat(world, u);
}

/**
 * Cells of a bridge across the moat cell `best` (a moat node), or null when no crossing starts
 * there. The crossing direction starts on a shore cell and has the shortest run of water.
 */
function bridgeCellsAt(world: World, best: number): number[] | null {
  const nav = world.nav;
  const N = nav.size;
  const mx = best % N;
  const mz = Math.floor(best / N);
  const moatAt = (x: number, z: number): boolean =>
    x >= 0 && z >= 0 && x < N && z < N && nav.isMoat(z * N + x);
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

/** Cells of the bridge laid from the pontooner's position, or null when nothing is in reach. */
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
  return bridgeCellsAt(world, best);
}

/**
 * Walks an idle pontooner to the nearest moat crossing it can reach. It orders a move onto the
 * water, which deploys the bridge once the pontooner is within reach.
 */
function seekCrossing(world: World, u: UnitEntity): void {
  const due = nextSeekTick.get(u) ?? 0;
  if (world.tick < due) return;
  nextSeekTick.set(u, world.tick + PONTOON.seekCooldownTicks);

  const nav = world.nav;
  const N = nav.size;
  const ux = Math.floor(u.pos.x);
  const uz = Math.floor(u.pos.z);
  const r = Math.ceil(PONTOON.seekRange);
  const found: { node: number; d: number }[] = [];
  for (let z = Math.max(0, uz - r); z <= Math.min(N - 1, uz + r); z++) {
    for (let x = Math.max(0, ux - r); x <= Math.min(N - 1, ux + r); x++) {
      const node = z * N + x;
      if (!nav.isMoat(node)) continue;
      const d = Math.hypot(x + 0.5 - u.pos.x, z + 0.5 - u.pos.z);
      if (d > PONTOON.seekRange) continue;
      found.push({ node, d });
    }
  }
  found.sort((a, b) => a.d - b.d);
  let tries = 0;
  for (const f of found) {
    if (tries >= PONTOON.seekTries) break;
    if (!bridgeCellsAt(world, f.node)) continue;
    tries++;
    const x = (f.node % N) + 0.5;
    const z = Math.floor(f.node / N) + 0.5;
    if (orderMove(world, u, x, z, 0)) return;
  }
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

/** Deploys pontoons and walks idle pontooners to a crossing. Runs before orders and movement. */
export function updatePontoons(world: World): void {
  let max = -1;
  for (const u of world.units) {
    if (!u.alive || u.type !== 'pontooner' || u.layer !== 0 || u.underground || u.move.link)
      continue;
    if (!wantsToDeploy(world, u)) continue;
    if (max < 0) max = PONTOON.maxActive - activePontoons(world);
    if (max <= 0) break;
    const cells = planBridge(world, u);
    if (cells) {
      layBridge(world, u, cells);
      max--;
    } else if (!u.orders[0] && u.waveId === 0) {
      seekCrossing(world, u);
    }
  }
}
