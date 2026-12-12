import type { UnitEntity } from './entities';

/** Uniform spatial hash over the map for units (TECH_PLAN §5.3, 4 m cells). Rebuilt each tick. */
export class SpatialHash {
  readonly dim: number;
  private readonly head: Int32Array;
  private next: Int32Array = new Int32Array(256);
  items: UnitEntity[] = [];

  constructor(
    mapSize: number,
    readonly cellSize: number,
  ) {
    this.dim = Math.ceil(mapSize / cellSize);
    this.head = new Int32Array(this.dim * this.dim).fill(-1);
  }

  private bucket(x: number, z: number): number {
    const d = this.dim;
    const bx = Math.min(d - 1, Math.max(0, Math.floor(x / this.cellSize)));
    const bz = Math.min(d - 1, Math.max(0, Math.floor(z / this.cellSize)));
    return bz * d + bx;
  }

  rebuild(units: UnitEntity[]): void {
    this.items = units;
    this.head.fill(-1);
    if (this.next.length < units.length) this.next = new Int32Array(units.length * 2);
    for (let i = 0; i < units.length; i++) {
      const u = units[i]!;
      const b = this.bucket(u.pos.x, u.pos.z);
      this.next[i] = this.head[b]!;
      this.head[b] = i;
    }
  }

  /** Calls `cb` with the index of every unit whose bucket overlaps the square around (x,z). */
  query(x: number, z: number, r: number, cb: (index: number, u: UnitEntity) => void): void {
    const d = this.dim;
    const cs = this.cellSize;
    const bx0 = Math.max(0, Math.floor((x - r) / cs));
    const bx1 = Math.min(d - 1, Math.floor((x + r) / cs));
    const bz0 = Math.max(0, Math.floor((z - r) / cs));
    const bz1 = Math.min(d - 1, Math.floor((z + r) / cs));
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        for (let i = this.head[bz * d + bx]!; i !== -1; i = this.next[i]!) cb(i, this.items[i]!);
      }
    }
  }
}
