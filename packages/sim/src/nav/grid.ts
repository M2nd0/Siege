import {
  CellFlag,
  NAV,
  STRUCTURE_STATS,
  WALLWALK_NONE,
  type BuiltMap,
  type EntityId,
  type Layer,
  type Side,
} from '@siege/shared';
import type { Entity, StructureEntity } from '../world/entities';

export type LinkKind = 'stairs';

/** Directed edge between nodes on different layers (TECH_PLAN §5.3). */
export interface NavLink {
  id: number;
  from: number;
  to: number;
  kind: LinkKind;
  /** Attackers only (no such links exist at the moment). */
  attOnly: boolean;
  /** Straight distance between the cell centres (m). */
  length: number;
  /** Path cost of using the link. */
  cost: number;
  /** Units per second that may enter, 0 = unlimited. */
  capacityPerSec: number;
  nextFreeTick: number;
  /** Structure that owns the link (none at the moment), 0 = map. */
  ownerId: EntityId | 0;
}

export const TerrainFlag = { MOAT: 1, FOREST: 2, RUBBLE: 4 } as const;

/**
 * Two-layer navigation grid (layer 0 = ground, layer 1 = wall-walk). Node index =
 * layer * size² + z * size + x.
 */
export class NavGrid {
  readonly size: number;
  /** Cells per layer. */
  readonly n: number;
  readonly walkable: Uint8Array;
  /** Id of the blocking structure on each node, 0 = none. */
  readonly structAt: Uint32Array;
  /** Ground terrain flags (`TerrainFlag`). */
  readonly terrain: Uint8Array;
  readonly wallWalkHeight: number;
  links: (NavLink | null)[] = [];
  readonly linksFrom = new Map<number, number[]>();
  readonly linksTo = new Map<number, number[]>();
  /** Set when blocking or links changed; FF_ATT_CORE needs a recompute. */
  dirty = true;
  /** Bumped on every change (A* callers may cache by it). */
  version = 0;
  /** Bumped when `walkable` or `terrain` change; invalidates `baseCost`. */
  terrainVersion = 0;
  private baseCostVersion = -1;
  private baseCostArr: Float64Array | null = null;
  private baseFreeArr: Uint8Array | null = null;

  constructor(
    readonly map: BuiltMap,
    private readonly entities: ReadonlyMap<EntityId, Entity>,
  ) {
    const N = map.size;
    this.size = N;
    this.n = N * N;
    this.walkable = new Uint8Array(2 * this.n);
    this.structAt = new Uint32Array(2 * this.n);
    this.terrain = new Uint8Array(this.n);
    this.wallWalkHeight = map.wallWalkHeight;
    for (let c = 0; c < this.n; c++) {
      const f = map.cellFlags[c]!;
      this.walkable[c] = f & CellFlag.STATIC_BLOCKED ? 0 : 1;
      this.walkable[this.n + c] = map.wallWalkOwner[c] !== WALLWALK_NONE ? 1 : 0;
      let t = 0;
      if (f & CellFlag.MOAT) t |= TerrainFlag.MOAT;
      if (f & CellFlag.FOREST) t |= TerrainFlag.FOREST;
      this.terrain[c] = t;
    }
  }

  node(layer: Layer, x: number, z: number): number {
    return layer * this.n + z * this.size + x;
  }

  nodeAt(layer: Layer, x: number, z: number): number {
    const N = this.size;
    const cx = Math.min(N - 1, Math.max(0, Math.floor(x)));
    const cz = Math.min(N - 1, Math.max(0, Math.floor(z)));
    return layer * this.n + cz * N + cx;
  }

  layerOf(node: number): Layer {
    return node >= this.n ? 1 : 0;
  }

  cellOf(node: number): number {
    return node >= this.n ? node - this.n : node;
  }

  /** Centre of a node's cell in world X/Z. */
  centerX(node: number): number {
    return (this.cellOf(node) % this.size) + 0.5;
  }

  centerZ(node: number): number {
    return Math.floor(this.cellOf(node) / this.size) + 0.5;
  }

  structureAt(node: number): StructureEntity | null {
    const id = this.structAt[node]!;
    if (id === 0) return null;
    const e = this.entities.get(id as EntityId);
    return e && e.kind === 'Structure' ? e : null;
  }

  /** Structure on this node that blocks movement for `side`, or null. */
  blockerFor(node: number, side: Side): StructureEntity | null {
    const s = this.structureAt(node);
    if (!s || !s.blocks || s.rubble) return null;
    if (s.gate && (s.open || s.side === side)) return null;
    return s;
  }

  /** Walkable and not blocked for `side`. */
  isOpen(node: number, side: Side): boolean {
    return this.walkable[node] === 1 && this.blockerFor(node, side) === null;
  }

  /** Terrain cost multiplier of an open node. */
  terrainCost(node: number): number {
    if (node >= this.n) return 1;
    const t = this.terrain[node]!;
    if (t & TerrainFlag.MOAT) return NAV.costMult.moat;
    if (t & TerrainFlag.RUBBLE) return NAV.costMult.rubble;
    if (t & TerrainFlag.FOREST) return NAV.costMult.forest;
    return 1;
  }

  /** True when the node is moat water. */
  isMoat(node: number): boolean {
    return node < this.n && (this.terrain[node]! & TerrainFlag.MOAT) !== 0;
  }

  /** Terrain speed multiplier at a node. */
  speedMult(node: number): number {
    if (node >= this.n) return 1;
    const t = this.terrain[node]!;
    if (t & TerrainFlag.MOAT) return NAV.speedMult.moat;
    if (t & TerrainFlag.RUBBLE) return NAV.speedMult.rubble;
    if (t & TerrainFlag.FOREST) return NAV.speedMult.forest;
    return 1;
  }

  /**
   * Cost to enter a node for `side`. ATT may path through destructible enemy structures at
   * `1 + (hp/150) × breachCostFactor` (TECH_PLAN §5.3, gates 0.3); DEF never paths through
   * blocking structures.
   */
  entryCost(node: number, side: Side): number {
    if (this.walkable[node] !== 1) return Infinity;
    const s = this.blockerFor(node, side);
    if (s) {
      if (side === 'ATT' && s.destructible && s.side !== side) {
        return 1 + (s.hp / NAV.destructibleHpPerCost) * STRUCTURE_STATS[s.type].breachCostFactor;
      }
      return Infinity;
    }
    return this.terrainCost(node);
  }

  /** Call after editing `walkable` or `terrain` directly. */
  terrainChanged(): void {
    this.terrainVersion++;
    this.markDirty();
  }

  /** Per-node entry cost ignoring structures (Infinity where not walkable). Cached. */
  baseCost(): Float64Array {
    if (!this.baseCostArr || this.baseCostVersion !== this.terrainVersion) {
      const arr = this.baseCostArr ?? new Float64Array(2 * this.n);
      const free = this.baseFreeArr ?? new Uint8Array(2 * this.n);
      for (let i = 0; i < 2 * this.n; i++) {
        const w = this.walkable[i] === 1;
        arr[i] = w ? this.terrainCost(i) : Infinity;
        free[i] = w ? 1 : 0;
      }
      this.baseCostArr = arr;
      this.baseFreeArr = free;
      this.baseCostVersion = this.terrainVersion;
    }
    return this.baseCostArr;
  }

  /** 1 where `baseCost` is finite. Cached together with it. */
  baseFree(): Uint8Array {
    this.baseCost();
    return this.baseFreeArr!;
  }

  /** Calls `cb` for every structure that currently occupies nav cells. */
  forEachBlockingStructure(cb: (s: StructureEntity) => void): void {
    for (const e of this.entities.values()) {
      if (e.kind === 'Structure' && e.blocks && !e.rubble && e.alive) cb(e);
    }
  }

  markDirty(): void {
    this.dirty = true;
    this.version++;
  }

  addLink(
    from: number,
    to: number,
    kind: LinkKind,
    opts: { attOnly?: boolean; capacityPerSec?: number; ownerId?: EntityId | 0 } = {},
  ): NavLink {
    const length = Math.hypot(
      this.centerX(from) - this.centerX(to),
      this.centerZ(from) - this.centerZ(to),
    );
    const dx = Math.abs(this.centerX(from) - this.centerX(to));
    const dz = Math.abs(this.centerZ(from) - this.centerZ(to));
    const octile = Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
    const link: NavLink = {
      id: this.links.length,
      from,
      to,
      kind,
      attOnly: opts.attOnly ?? false,
      length,
      cost: octile + NAV.linkExtraCost,
      capacityPerSec: opts.capacityPerSec ?? 0,
      nextFreeTick: 0,
      ownerId: opts.ownerId ?? 0,
    };
    this.links.push(link);
    push(this.linksFrom, from, link.id);
    push(this.linksTo, to, link.id);
    this.markDirty();
    return link;
  }

  removeLink(id: number): void {
    const link = this.links[id];
    if (!link) return;
    this.links[id] = null;
    pull(this.linksFrom, link.from, id);
    pull(this.linksTo, link.to, id);
    this.markDirty();
  }

  /** Link usable by `side` from `from` to `to`, or null. */
  findLink(from: number, to: number, side: Side): NavLink | null {
    for (const id of this.linksFrom.get(from) ?? []) {
      const l = this.links[id];
      if (l && l.to === to && (!l.attOnly || side === 'ATT')) return l;
    }
    return null;
  }

  /** Sets or clears the structure on a set of cells of one layer. */
  setStructureCells(layer: Layer, cells: readonly number[], id: EntityId | 0): void {
    const off = layer * this.n;
    for (const c of cells) this.structAt[off + c] = id;
    this.markDirty();
  }
}

function push(m: Map<number, number[]>, k: number, v: number): void {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

function pull(m: Map<number, number[]>, k: number, v: number): void {
  const a = m.get(k);
  if (!a) return;
  const i = a.indexOf(v);
  if (i >= 0) a.splice(i, 1);
  if (a.length === 0) m.delete(k);
}
