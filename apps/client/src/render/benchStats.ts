/** Pure helpers for the frame-time benchmark (`?bench=1`) and the FPS counter. */

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

export interface BenchLineInput {
  level: string;
  p95Ms: number;
  avgMs: number;
  p50Ms: number;
  maxMs: number;
  frames: number;
  draws: number;
  triangles: number;
  /** Canvas drawing-buffer size and the GPU string (may be empty when masked). */
  width?: number;
  height?: number;
  gpu?: string;
}

/** One line with the numbers worth pasting back: `BENCH gfx=low p95=… ms …`. */
export function formatBenchLine(r: BenchLineInput): string {
  const f = (n: number): string => n.toFixed(1);
  const parts = [
    `BENCH gfx=${r.level}`,
    `p95=${f(r.p95Ms)}ms`,
    `p50=${f(r.p50Ms)}ms`,
    `avg=${f(r.avgMs)}ms`,
    `max=${f(r.maxMs)}ms`,
    `fps=${(1000 / Math.max(0.01, r.avgMs)).toFixed(0)}`,
    `frames=${r.frames}`,
    `draws=${r.draws}`,
    `tris=${r.triangles}`,
  ];
  if (r.width && r.height) parts.push(`res=${r.width}x${r.height}`);
  if (r.gpu) parts.push(`gpu="${r.gpu.replace(/"/g, "'")}"`);
  return parts.join(' ');
}
