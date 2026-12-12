/**
 * Monotone bucket queue (Dial's algorithm) with bucket width 1. Exact for Dijkstra when every
 * edge costs ≥ 1, which holds for the nav grid (step ≥ 1 × multiplier ≥ 1, links ≥ 1).
 * Order within a bucket is LIFO and deterministic.
 */
export class BucketQueue {
  private head = new Int32Array(1024).fill(-1);
  private node = new Int32Array(1 << 17);
  private key = new Float64Array(1 << 17);
  private nxt = new Int32Array(1 << 17);
  private count = 0;
  private cursor = 0;
  private maxBucket = -1;
  size = 0;

  clear(): void {
    if (this.maxBucket >= 0) this.head.fill(-1, 0, this.maxBucket + 1);
    this.count = 0;
    this.cursor = 0;
    this.maxBucket = -1;
    this.size = 0;
  }

  push(key: number, val: number): void {
    const b = Math.floor(key);
    if (b >= this.head.length) {
      let len = this.head.length;
      while (len <= b) len *= 2;
      const h = new Int32Array(len).fill(-1);
      h.set(this.head);
      this.head = h;
    }
    if (this.count === this.node.length) {
      const len = this.node.length * 2;
      const n = new Int32Array(len);
      n.set(this.node);
      this.node = n;
      const k = new Float64Array(len);
      k.set(this.key);
      this.key = k;
      const x = new Int32Array(len);
      x.set(this.nxt);
      this.nxt = x;
    }
    const e = this.count++;
    this.node[e] = val;
    this.key[e] = key;
    this.nxt[e] = this.head[b]!;
    this.head[b] = e;
    if (b > this.maxBucket) this.maxBucket = b;
    if (b < this.cursor) this.cursor = b;
    this.size++;
  }

  /** Pops the entry with the smallest bucket; returns its entry index (read key/node). */
  popEntry(): number {
    while (this.head[this.cursor] === -1) this.cursor++;
    const e = this.head[this.cursor]!;
    this.head[this.cursor] = this.nxt[e]!;
    this.size--;
    return e;
  }

  keyOf(entry: number): number {
    return this.key[entry]!;
  }

  nodeOf(entry: number): number {
    return this.node[entry]!;
  }
}
