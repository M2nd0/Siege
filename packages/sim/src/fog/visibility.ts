import {
  CAMP,
  isBuildingType,
  CellFlag,
  FOG,
  SIEGE_UNIT_TYPES,
  STRUCTURE_STATS,
  sampleHeight,
  type BuiltMap,
  type Side,
} from '@siege/shared';
import type { World } from '../world/world';
import { updateReveal } from './reveal';

const SIEGE: readonly string[] = SIEGE_UNIT_TYPES;

/**
 * Per-side visibility on a 2 m grid (TECH_PLAN §5.10), recomputed every 4 ticks. P2 computes
 * the visible cells from every vision source; P3 adds the reveal / last-known rules and
 * `viewFor` filtering on top.
 */
export class Visibility {
  readonly dim: number;
  readonly cell = FOG.cellSize;
  readonly vis: Record<Side, Uint8Array>;
  private readonly permanent: Record<Side, Uint8Array>;
  lastTick = -Infinity;

  constructor(map: BuiltMap) {
    this.dim = Math.ceil(map.size / FOG.cellSize);
    const n = this.dim * this.dim;
    this.vis = { ATT: new Uint8Array(n), DEF: new Uint8Array(n) };
    this.permanent = { ATT: new Uint8Array(n), DEF: new Uint8Array(n) };
    // Permanent vision: ATT sees the forest and the hill, DEF the inside of the outer wall and
    // the moat. A fog cell counts if any of its map cells qualifies.
    const N = map.size;
    const hill = map.def.hill;
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const f = map.cellFlags[z * N + x]!;
        const k = this.index(x + 0.5, z + 0.5);
        const onHill = Math.hypot(x + 0.5 - hill.center.x, z + 0.5 - hill.center.z) <= hill.radius;
        if (f & CellFlag.FOREST || onHill) this.permanent.ATT[k] = 1;
        if (f & (CellFlag.INSIDE_OUTER | CellFlag.MOAT)) this.permanent.DEF[k] = 1;
      }
    }
    // The outer wall ring itself is inside the castle.
    const R = map.def.outerWall.rect;
    for (let z = R.z0; z < R.z1; z++) {
      for (let x = R.x0; x < R.x1; x++) this.permanent.DEF[this.index(x + 0.5, z + 0.5)] = 1;
    }
  }

  index(x: number, z: number): number {
    const d = this.dim;
    const cx = Math.min(d - 1, Math.max(0, Math.floor(x / this.cell)));
    const cz = Math.min(d - 1, Math.max(0, Math.floor(z / this.cell)));
    return cz * d + cx;
  }

  isVisible(side: Side, x: number, z: number): boolean {
    return this.vis[side][this.index(x, z)] === 1;
  }

  private stamp(g: Uint8Array, x: number, z: number, r: number): void {
    const d = this.dim;
    const c = this.cell;
    const x0 = Math.max(0, Math.floor((x - r) / c));
    const x1 = Math.min(d - 1, Math.floor((x + r) / c));
    const z0 = Math.max(0, Math.floor((z - r) / c));
    const z1 = Math.min(d - 1, Math.floor((z + r) / c));
    const r2 = r * r;
    for (let cz = z0; cz <= z1; cz++) {
      const dz = (cz + 0.5) * c - z;
      for (let cx = x0; cx <= x1; cx++) {
        const dx = (cx + 0.5) * c - x;
        if (dx * dx + dz * dz <= r2) g[cz * d + cx] = 1;
      }
    }
  }

  /** Recomputes both grids from the current vision sources. */
  compute(world: World): void {
    this.lastTick = world.tick;
    const att = this.vis.ATT;
    const def = this.vis.DEF;
    att.set(this.permanent.ATT);
    def.set(this.permanent.DEF);
    for (const e of world.entities.values()) {
      if (!e.alive) continue;
      if (e.kind === 'Unit') {
        if (e.underground) continue;
        if (e.side === 'ATT') {
          let r: number = SIEGE.includes(e.type) ? FOG.att.siege : FOG.att.unit;
          if (sampleHeight(world.map, e.pos.x, e.pos.z) > FOG.att.hillHeight) r = FOG.att.onHill;
          this.stamp(att, e.pos.x, e.pos.z, r);
        } else {
          this.stamp(def, e.pos.x, e.pos.z, FOG.def.guard);
        }
      } else if (e.kind === 'Hero') {
        if (e.side === 'ATT') {
          this.stamp(att, e.pos.x, e.pos.z, e.controlled ? FOG.att.unit : FOG.att.heroAi);
        } else this.stamp(def, e.pos.x, e.pos.z, FOG.def.hero);
      } else if (e.kind === 'Structure' && e.side === 'DEF' && !e.rubble) {
        const tower = STRUCTURE_STATS[e.type].range > 0 && e.turret !== null;
        this.stamp(def, e.pos.x, e.pos.z, tower ? FOG.def.tower : FOG.def.structure);
      } else if (e.kind === 'Structure' && e.side === 'ATT' && isBuildingType(e.type)) {
        // v1.1 §5.3: ATT buildings see as far as the camp watch shoots.
        this.stamp(att, e.pos.x, e.pos.z, CAMP.watchRange);
      }
    }
  }
}

/** Recomputes visibility every `FOG.updateTicks` ticks. */
export function updateVisibility(world: World): void {
  if (world.tick - world.vis.lastTick >= FOG.updateTicks) {
    world.vis.compute(world);
    updateReveal(world);
  }
}
