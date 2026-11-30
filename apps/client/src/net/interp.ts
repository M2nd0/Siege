/**
 * Snapshot interpolation (TECH_PLAN §8.4): remote entities render `interpDelayMs` behind the
 * newest snapshot, interpolating linearly (yaw along the shortest arc). When the render time
 * passes the newest snapshot, positions extrapolate for at most `maxExtrapolateMs`.
 */
import { CLIENT, type ViewEntity } from '@siege/shared';

export interface InterpFrame {
  /** Local receive time (ms) of the snapshot, corrected to the sim tick grid. */
  time: number;
  tick: number;
  entities: Map<number, ViewEntity>;
}

export interface InterpolatedEntity {
  /** The newest known state (type, hp, flags, …). */
  e: ViewEntity;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const TAU = Math.PI * 2;

/** Shortest-arc interpolation between two angles. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

export class InterpolationBuffer {
  private frames: InterpFrame[] = [];
  /** Offset between the tick clock and local time (ms), smoothed. */
  private offset: number | null = null;

  constructor(
    private readonly tickMs: number,
    private readonly delayMs = CLIENT.interpDelayMs,
    private readonly maxExtrapolateMs = CLIENT.maxExtrapolateMs,
    private readonly capacity = CLIENT.interpBufferSize,
  ) {}

  get size(): number {
    return this.frames.length;
  }

  get newest(): InterpFrame | undefined {
    return this.frames[this.frames.length - 1];
  }

  clear(): void {
    this.frames = [];
    this.offset = null;
  }

  /**
   * Adds a snapshot received at local time `now`. Frame times live on the tick grid
   * (`tick × tickMs + offset`), where the offset tracks the arrival time with a slow filter
   * that only follows late packets slowly, so jitter does not reorder frames in time.
   */
  push(tick: number, entities: readonly ViewEntity[], now: number): void {
    const last = this.newest;
    if (last && tick <= last.tick) return;
    const base = tick * this.tickMs;
    const sample = now - base;
    if (this.offset === null) this.offset = sample;
    // Early packets pull the clock forward at once; late ones only slowly (jitter tolerance).
    else if (sample < this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.05;
    const map = new Map<number, ViewEntity>();
    for (const e of entities) map.set(e.id, e);
    this.frames.push({ time: base, tick, entities: map });
    if (this.frames.length > this.capacity) this.frames.shift();
  }

  /** Render time on the frame clock for local time `now`. */
  renderTime(now: number): number {
    return now - (this.offset ?? 0) - this.delayMs;
  }

  /**
   * Interpolated entities at local time `now`. Entities absent from the newest frame are not
   * returned (they left the view or died).
   */
  sample(now: number): InterpolatedEntity[] {
    const out: InterpolatedEntity[] = [];
    const n = this.frames.length;
    if (n === 0) return out;
    const newest = this.frames[n - 1]!;
    const t = this.renderTime(now);
    // Find frames a ≤ t < b.
    let a: InterpFrame | null = null;
    let b: InterpFrame | null = null;
    for (let i = n - 1; i >= 0; i--) {
      const f = this.frames[i]!;
      if (f.time <= t) {
        a = f;
        b = this.frames[i + 1] ?? null;
        break;
      }
    }
    if (!a) {
      // Render time before the oldest frame: hold the oldest state.
      a = this.frames[0]!;
      b = null;
    }
    for (const e of newest.entities.values()) {
      const ea = a.entities.get(e.id);
      const eb = b?.entities.get(e.id);
      if (ea && eb && b) {
        const k = (t - a.time) / (b.time - a.time);
        out.push({
          e,
          x: ea.x + (eb.x - ea.x) * k,
          y: ea.y + (eb.y - ea.y) * k,
          z: ea.z + (eb.z - ea.z) * k,
          yaw: lerpAngle(ea.yaw, eb.yaw, k),
        });
      } else if (ea && !b && a !== newest) {
        out.push({ e, x: ea.x, y: ea.y, z: ea.z, yaw: ea.yaw });
      } else if (ea && a === newest) {
        // Past the newest frame: extrapolate from the previous frame's velocity.
        const prev = n >= 2 ? this.frames[n - 2]! : null;
        const ep = prev?.entities.get(e.id);
        const over = Math.min(t - a.time, this.maxExtrapolateMs);
        if (ep && prev && over > 0) {
          const k = over / (a.time - prev.time);
          out.push({
            e,
            x: ea.x + (ea.x - ep.x) * k,
            y: ea.y + (ea.y - ep.y) * k,
            z: ea.z + (ea.z - ep.z) * k,
            yaw: ea.yaw,
          });
        } else {
          out.push({ e, x: ea.x, y: ea.y, z: ea.z, yaw: ea.yaw });
        }
      } else {
        // New entity (not in the older frame): show it at its first known state.
        const first = eb ?? e;
        out.push({ e, x: first.x, y: first.y, z: first.z, yaw: first.yaw });
      }
    }
    return out;
  }
}
