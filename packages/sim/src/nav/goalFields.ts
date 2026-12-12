import { MOVEMENT, type Side } from '@siege/shared';
import { BucketQueue } from './bucketQueue';
import type { NavGrid } from './grid';

const DX = [1, -1, 0, 0, 1, -1, 1, -1];
const DZ = [0, 0, 1, -1, 1, 1, -1, -1];
const DL = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
/** Direction index of the opposite step (from a neighbour back to the cell). */
const OPP = [1, 0, 3, 2, 7, 6, 5, 4];

export { DX as GF_DX, DZ as GF_DZ };

/** Cells (layer 0) a unit of `side` may stand on: walkable and not blocked for that side. */
export interface OpenMask {
  version: number;
  side: Side;
  free: Uint8Array;
}

/** Per-side open masks and connected-component labels, cached by the passability version. */
export class NavQueries {
  private readonly masks: Partial<Record<Side, OpenMask>> = {};
  private readonly labels: Partial<Record<Side, { version: number; label: Int32Array }>> = {};

  constructor(private readonly nav: NavGrid) {}

  mask(side: Side): OpenMask {
    const nav = this.nav;
    let m = this.masks[side];
    if (!m || m.version !== nav.version) {
      const free = new Uint8Array(nav.n);
      for (let i = 0; i < nav.n; i++) free[i] = nav.isOpen(i, side) ? 1 : 0;
      m = { version: nav.version, side, free };
      this.masks[side] = m;
    }
    return m;
  }

  /**
   * Connected components of the open ground cells (8 neighbours, no corner cutting), 1-based
   * labels, 0 = not open. Used to decide reachability at order time (M6).
   */
  components(side: Side): Int32Array {
    const nav = this.nav;
    const cached = this.labels[side];
    if (cached && cached.version === nav.version) return cached.label;
    const free = this.mask(side).free;
    const N = nav.size;
    const label = new Int32Array(nav.n);
    const stack = new Int32Array(nav.n);
    let next = 1;
    for (let s = 0; s < nav.n; s++) {
      if (!free[s] || label[s]) continue;
      let sp = 0;
      stack[sp++] = s;
      label[s] = next;
      while (sp > 0) {
        const c = stack[--sp]!;
        const cx = c % N;
        const cz = (c - cx) / N;
        for (let d = 0; d < 8; d++) {
          const nx = cx + DX[d]!;
          const nz = cz + DZ[d]!;
          if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
          const v = nz * N + nx;
          if (!free[v] || label[v]) continue;
          if (d >= 4 && (!free[cz * N + nx] || !free[nz * N + cx])) continue;
          label[v] = next;
          stack[sp++] = v;
        }
      }
      next++;
    }
    this.labels[side] = { version: nav.version, label };
    return label;
  }
}

/**
 * Dijkstra flow field towards one goal cell on the ground layer (UNIT_CONTROL v1.2 M1).
 * `dir[c]` is the step (index into the 8 neighbours) from c towards the goal, -1 at the goal
 * and at unreachable cells. Built incrementally under a per-tick expansion budget.
 */
export class GoalField {
  readonly dist: Float64Array;
  readonly dir: Int8Array;
  /** Passability version the field was built from. */
  readonly version: number;
  done = false;
  lastUsed = 0;
  /** Tick the build was queued. */
  queuedTick = 0;
  private started = false;

  constructor(
    readonly side: Side,
    readonly goal: number,
    readonly mask: OpenMask,
    n: number,
    tick: number,
  ) {
    this.dist = new Float64Array(n).fill(Infinity);
    this.dir = new Int8Array(n).fill(-1);
    this.version = mask.version;
    this.queuedTick = tick;
    this.lastUsed = tick;
  }

  /** Runs up to `budget` cell expansions; returns the number used. */
  build(nav: NavGrid, queue: BucketQueue, budget: number): number {
    const { dist, dir } = this;
    const free = this.mask.free;
    const N = nav.size;
    const cost = nav.baseCost();
    if (!this.started) {
      this.started = true;
      queue.clear();
      dist[this.goal] = 0;
      queue.push(0, this.goal);
    }
    let used = 0;
    while (queue.size > 0 && used < budget) {
      const e = queue.popEntry();
      const key = queue.keyOf(e);
      const u = queue.nodeOf(e);
      if (key > dist[u]!) continue;
      used++;
      const ux = u % N;
      const uz = (u - ux) / N;
      for (let d = 0; d < 8; d++) {
        const vx = ux + DX[d]!;
        const vz = uz + DZ[d]!;
        if (vx < 0 || vz < 0 || vx >= N || vz >= N) continue;
        const v = vz * N + vx;
        if (!free[v]) continue;
        if (d >= 4 && (!free[uz * N + vx] || !free[vz * N + ux])) continue;
        // Cost of leaving v towards u: terrain of v (the cell the unit stands in).
        const nd = key + DL[d]! * cost[v]!;
        if (nd < dist[v]!) {
          dist[v] = nd;
          dir[v] = OPP[d]!;
          queue.push(nd, v);
        }
      }
    }
    if (queue.size === 0) this.done = true;
    return used;
  }

  /** True when `cell` has been settled (its direction is final). */
  settled(cell: number): boolean {
    return this.done || this.dist[cell]! < Infinity;
  }
}

/** One `blocked` movement-order result (debug overlay and test report, M8). */
export interface BlockedEntry {
  tick: number;
  id: number;
  x: number;
  z: number;
}

export interface MoveStats {
  /** Ticks from the last passability change until every in-use field was rebuilt. */
  repathLatencyTicks: number;
  /** Longest a unit waited for its field (ticks). */
  maxPathWaitTicks: number;
  fieldsBuilt: number;
  cellsExpanded: number;
}

/** Cache of goal fields (M1, M9): built lazily FIFO under `MOVEMENT.pathBudgetCells` per tick. */
export class GoalFields {
  private readonly fields = new Map<number, GoalField>();
  private readonly queue: GoalField[] = [];
  private readonly bq = new BucketQueue();
  private seenVersion = -1;
  private changeTick = -1;
  readonly stats: MoveStats = {
    repathLatencyTicks: 0,
    maxPathWaitTicks: 0,
    fieldsBuilt: 0,
    cellsExpanded: 0,
  };
  /** Cells expanded in the last `step` call (debug overlay). */
  lastBudgetUsed = 0;

  constructor(
    private readonly nav: NavGrid,
    private readonly q: NavQueries,
  ) {}

  get size(): number {
    return this.fields.size;
  }

  private key(side: Side, goal: number): number {
    return goal * 2 + (side === 'ATT' ? 0 : 1);
  }

  /** Field for a goal cell (possibly still building). Marks it used. */
  get(side: Side, goal: number, tick: number): GoalField {
    const k = this.key(side, goal);
    let f = this.fields.get(k);
    if (!f) {
      f = new GoalField(side, goal, this.q.mask(side), this.nav.n, tick);
      this.fields.set(k, f);
      this.queue.push(f);
      this.evict(k);
    }
    f.lastUsed = tick;
    return f;
  }

  /** True when `f` is the cache's live field for its goal (not superseded or evicted). */
  isLive(f: GoalField): boolean {
    return this.fields.get(this.key(f.side, f.goal)) === f;
  }

  private evict(keep: number): void {
    if (this.fields.size <= MOVEMENT.fieldCacheMax) return;
    let oldestK = -1;
    let oldest = Infinity;
    for (const [k, f] of this.fields) {
      if (k !== keep && f.done && f.lastUsed < oldest) {
        oldest = f.lastUsed;
        oldestK = k;
      }
    }
    if (oldestK >= 0) this.fields.delete(oldestK);
  }

  /** Called once per tick before movement: detects passability changes, advances builds. */
  step(tick: number): void {
    const nav = this.nav;
    if (nav.version !== this.seenVersion) {
      if (this.seenVersion >= 0) this.invalidate(tick);
      this.seenVersion = nav.version;
    }
    let budget: number = MOVEMENT.pathBudgetCells;
    this.lastBudgetUsed = 0;
    while (budget > 0 && this.queue.length > 0) {
      const f = this.queue[0]!;
      if (!this.isLive(f)) {
        this.queue.shift();
        continue;
      }
      const used = f.build(nav, this.bq, budget);
      budget -= used;
      this.lastBudgetUsed += used;
      this.stats.cellsExpanded += used;
      if (f.done) {
        this.queue.shift();
        this.stats.fieldsBuilt++;
        this.pending.delete(this.key(f.side, f.goal));
        if (this.changeTick >= 0 && !this.queue.some((q) => q.queuedTick >= this.changeTick)) {
          this.stats.repathLatencyTicks = tick - this.changeTick + 1;
          this.changeTick = -1;
        }
      } else break;
    }
  }

  /** M9: replaces every recently used field by a rebuild against the new passability. */
  private invalidate(tick: number): void {
    const mask = new Map<Side, OpenMask>();
    for (const [k, f] of [...this.fields]) {
      if (tick - f.lastUsed > MOVEMENT.fieldIdleTicks) {
        this.fields.delete(k);
        continue;
      }
      if (!f.done && f.version === this.nav.version) continue;
      let m = mask.get(f.side);
      if (!m) {
        m = this.q.mask(f.side);
        mask.set(f.side, m);
      }
      const nf = new GoalField(f.side, f.goal, m, this.nav.n, tick);
      nf.lastUsed = f.lastUsed;
      // The old field keeps serving until the new one completes.
      this.pending.set(k, f);
      this.fields.set(k, nf);
      this.queue.push(nf);
    }
    if (this.fields.size > 0) this.changeTick = tick;
  }

  /** Superseded fields still read by units until their replacement is built. */
  private readonly pending = new Map<number, GoalField>();

  /** The field a unit should read: the live one when finished, else the one it replaces. */
  readable(f: GoalField): GoalField | null {
    if (f.done) return f;
    const old = this.pending.get(this.key(f.side, f.goal));
    return old && old.done ? old : null;
  }

  noteWait(ticks: number): void {
    if (ticks > this.stats.maxPathWaitTicks) this.stats.maxPathWaitTicks = ticks;
  }
}
