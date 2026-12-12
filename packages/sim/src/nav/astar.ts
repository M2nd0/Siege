import { NAV, type Side } from '@siege/shared';
import { MinHeap } from './heap';
import { DIRS } from './flowfield';
import type { NavGrid } from './grid';

interface Scratch {
  g: Float64Array;
  parent: Int32Array;
  stamp: Uint32Array;
  closed: Uint32Array;
  gen: number;
  heap: MinHeap;
}

const scratchByGrid = new WeakMap<NavGrid, Scratch>();

function scratch(nav: NavGrid): Scratch {
  let s = scratchByGrid.get(nav);
  if (!s) {
    const n2 = 2 * nav.n;
    s = {
      g: new Float64Array(n2),
      parent: new Int32Array(n2),
      stamp: new Uint32Array(n2),
      closed: new Uint32Array(n2),
      gen: 0,
      heap: new MinHeap(4096),
    };
    scratchByGrid.set(nav, s);
  }
  return s;
}

/**
 * A* on both layers for commander orders (TECH_PLAN §5.3): 8-neighbour, octile heuristic, no
 * corner cutting. DEF treats its own gates as open and never paths through blocking
 * structures; ATT may path through destructible enemy structures (it breaks them). The goal
 * node may be a structure cell (attack target). With `strict`, only open cells are entered
 * (no path through any blocking structure except the goal itself): used to test whether a
 * target is reachable without breaking something else first. Returns the node list excluding
 * `start`, or null when unreachable.
 */
export function findPath(
  nav: NavGrid,
  start: number,
  goal: number,
  side: Side,
  maxExpansions: number = NAV.astarMaxExpansions,
  strict = false,
): number[] | null {
  if (start === goal) return [];
  const sc = scratch(nav);
  const gen = ++sc.gen;
  const { g, parent, stamp, closed, heap } = sc;
  const N = nav.size;
  const n = nav.n;
  const goalCell = goal >= n ? goal - n : goal;
  const gx = goalCell % N;
  const gz = (goalCell - gx) / N;
  const h = (node: number): number => {
    const c = node >= n ? node - n : node;
    const x = c % N;
    const dx = Math.abs(x - gx);
    const dz = Math.abs((c - x) / N - gz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  const entry = (node: number): number => {
    if (node === goal) return 1;
    if (strict) return nav.isOpen(node, side) ? nav.terrainCost(node) : Infinity;
    return nav.entryCost(node, side);
  };
  heap.clear();
  stamp[start] = gen;
  g[start] = 0;
  parent[start] = -1;
  heap.push(h(start), start);
  let expansions = 0;
  while (heap.size > 0) {
    const u = heap.pop();
    if (closed[u] === gen) continue;
    closed[u] = gen;
    if (u === goal) {
      const path: number[] = [];
      for (let c = goal; c !== start; c = parent[c]!) path.push(c);
      return path.reverse();
    }
    if (++expansions > maxExpansions) return null;
    const gu = g[u]!;
    const layerOff = u >= n ? n : 0;
    const cell = u - layerOff;
    const ux = cell % N;
    const uz = (cell - ux) / N;
    for (let d = 0; d < 8; d++) {
      const dir = DIRS[d]!;
      const vx = ux + dir[0];
      const vz = uz + dir[1];
      if (vx < 0 || vz < 0 || vx >= N || vz >= N) continue;
      const v = layerOff + vz * N + vx;
      if (closed[v] === gen) continue;
      const c = entry(v);
      if (c === Infinity) continue;
      if (dir[0] !== 0 && dir[1] !== 0) {
        if (
          !nav.isOpen(layerOff + vz * N + ux, side) ||
          !nav.isOpen(layerOff + uz * N + vx, side)
        ) {
          continue;
        }
      }
      relax(v, gu + dir[2] * c, u);
    }
    for (const id of nav.linksFrom.get(u) ?? []) {
      const l = nav.links[id];
      if (!l || (l.attOnly && side !== 'ATT')) continue;
      const v = l.to;
      if (closed[v] === gen) continue;
      const c = entry(v);
      if (c === Infinity) continue;
      relax(v, gu + l.cost * c, u);
    }
  }
  return null;

  function relax(v: number, nd: number, u: number): void {
    if (stamp[v] !== gen || nd < g[v]!) {
      stamp[v] = gen;
      g[v] = nd;
      parent[v] = u;
      heap.push(nd + h(v), v);
    }
  }
}
