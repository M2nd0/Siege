import type { Side } from '@siege/shared';
import { BucketQueue } from './bucketQueue';
import type { NavGrid } from './grid';

/** 8-neighbour offsets (dx, dz) and step lengths. */
export const DIRS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

const DX = Int32Array.from(DIRS.map((d) => d[0]));
const DZ = Int32Array.from(DIRS.map((d) => d[1]));
const DL = Float64Array.from(DIRS.map((d) => d[2]));

/**
 * Dijkstra flow field towards a set of seed nodes over both layers and their links
 * (TECH_PLAN §5.3, `FF_ATT_CORE`). `next[v]` is the node a unit at v should move to; `-1` at
 * seeds and unreachable nodes. `nextLink[v]` is the link id used for that step, or -1.
 */
export class FlowField {
  readonly dist: Float64Array;
  readonly next: Int32Array;
  readonly nextLink: Int32Array;
  readonly seed: Uint8Array;
  private readonly entry: Float64Array;
  private readonly free: Uint8Array;
  private readonly hasLinksTo: Uint8Array;
  private readonly heap = new BucketQueue();
  /** Duration of the last compute (ms), for logging/benchmarks. */
  lastComputeMs = 0;

  constructor(
    private readonly nav: NavGrid,
    readonly side: Side,
  ) {
    const n2 = 2 * nav.n;
    this.dist = new Float64Array(n2);
    this.next = new Int32Array(n2);
    this.nextLink = new Int32Array(n2);
    this.seed = new Uint8Array(n2);
    this.entry = new Float64Array(n2);
    this.free = new Uint8Array(n2);
    this.hasLinksTo = new Uint8Array(n2);
  }

  compute(seeds: readonly number[], now: () => number = () => 0): void {
    const t0 = now();
    const nav = this.nav;
    const { dist, next, nextLink, entry, free, seed, heap, side, hasLinksTo } = this;
    const N = nav.size;
    const n = nav.n;
    const base = nav.baseCost();
    entry.set(base);
    free.set(nav.baseFree());
    nav.forEachBlockingStructure((s) => {
      const off = s.layer * n;
      for (const c of s.cells) {
        const i = off + c;
        if (nav.structAt[i] !== s.id) continue;
        const cost = nav.entryCost(i, side);
        entry[i] = cost;
        free[i] = cost !== Infinity && nav.blockerFor(i, side) === null ? 1 : 0;
      }
    });
    dist.fill(Infinity);
    next.fill(-1);
    nextLink.fill(-1);
    seed.fill(0);
    hasLinksTo.fill(0);
    for (const k of nav.linksTo.keys()) hasLinksTo[k] = 1;
    heap.clear();
    for (const s of seeds) {
      dist[s] = 0;
      seed[s] = 1;
      heap.push(0, s);
    }
    const links = nav.links;
    const relax = (v: number, nd: number, u: number): void => {
      if (nd < dist[v]! && entry[v] !== Infinity) {
        dist[v] = nd;
        next[v] = u;
        nextLink[v] = -1;
        heap.push(nd, v);
      }
    };
    while (heap.size > 0) {
      const entryIdx = heap.popEntry();
      const key = heap.keyOf(entryIdx);
      const u = heap.nodeOf(entryIdx);
      if (key > dist[u]!) continue;
      const mult = seed[u] ? 1 : entry[u]!;
      const layerOff = u >= n ? n : 0;
      const cell = u - layerOff;
      const ux = cell % N;
      const uz = (cell - ux) / N;
      const fastPath = ux > 0 && uz > 0 && ux < N - 1 && uz < N - 1;
      const ortho = key + mult;
      const diag = key + Math.SQRT2 * mult;
      // Orthogonal neighbours: E, W, S, N.
      const fE = free[u + 1]!;
      const fW = free[u - 1]!;
      const fS = free[u + N]!;
      const fN = free[u - N]!;
      if (fastPath) {
        relax(u + 1, ortho, u);
        relax(u - 1, ortho, u);
        relax(u + N, ortho, u);
        relax(u - N, ortho, u);
        // Diagonals only without corner cutting (both orthogonal cells free).
        if (fE && fS) relax(u + N + 1, diag, u);
        if (fW && fS) relax(u + N - 1, diag, u);
        if (fE && fN) relax(u - N + 1, diag, u);
        if (fW && fN) relax(u - N - 1, diag, u);
      } else {
        for (let d = 0; d < 8; d++) {
          const vx = ux + DX[d]!;
          const vz = uz + DZ[d]!;
          if (vx < 0 || vz < 0 || vx >= N || vz >= N) continue;
          if (
            d >= 4 &&
            (free[layerOff + vz * N + ux] === 0 || free[layerOff + uz * N + vx] === 0)
          ) {
            continue;
          }
          relax(layerOff + vz * N + vx, key + DL[d]! * mult, u);
        }
      }
      if (hasLinksTo[u]) {
        for (const id of nav.linksTo.get(u)!) {
          const l = links[id];
          if (!l || (l.attOnly && side !== 'ATT')) continue;
          const v = l.from;
          if (entry[v] === Infinity) continue;
          const nd = key + l.cost * mult;
          if (nd < dist[v]!) {
            dist[v] = nd;
            next[v] = u;
            nextLink[v] = id;
            heap.push(nd, v);
          }
        }
      }
    }
    this.lastComputeMs = now() - t0;
  }
}
