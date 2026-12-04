/**
 * Order markers (UNIT_CONTROL v1.2 K1): shown at once when a command is given, coloured by the
 * order kind; a server reject or an `approx` result turns the marker grey (`approx` also moves
 * it to the resolved point). Pure state, drawn by `render/overlays.ts`.
 */
import { CLIENT } from '@siege/shared';
import type { OrderName } from './orderTracker';

export interface Marker {
  key: number;
  kind: OrderName;
  x: number;
  z: number;
  at: number;
  grey: boolean;
  /** Why it is grey (shown in the status line), '' while fine. */
  reason: string;
}

/** Attack is drawn as a crosshair, everything else as a ring. */
export const markerShape = (kind: OrderName): 'ring' | 'cross' =>
  kind === 'attack' ? 'cross' : 'ring';

export class MarkerBoard {
  private list: Marker[] = [];
  private next = 1;
  /** The last few markers ever placed, kept after they expire (tests, diagnostics). */
  private readonly past: Marker[] = [];

  add(kind: OrderName, x: number, z: number, now: number): number {
    const key = this.next++;
    const m: Marker = { key, kind, x, z, at: now, grey: false, reason: '' };
    this.list.push(m);
    this.past.push(m);
    if (this.past.length > 16) this.past.shift();
    return key;
  }

  /** Reject (`point` undefined) or approx (`point` = where the order really goes). */
  grey(key: number, reason: string, point?: { x: number; z: number }): void {
    const m = this.list.find((k) => k.key === key);
    if (!m) return;
    m.grey = true;
    m.reason = reason;
    if (point) {
      m.x = point.x;
      m.z = point.z;
    }
  }

  recent(): readonly Marker[] {
    return this.past;
  }

  /** Markers still alive at `now` (expired ones are dropped). */
  active(now: number): readonly Marker[] {
    if (this.list.some((m) => now - m.at >= CLIENT.markerMs)) {
      this.list = this.list.filter((m) => now - m.at < CLIENT.markerMs);
    }
    return this.list;
  }
}

/** Colour, scale and opacity of a marker `age` ms after it was placed. */
export function markerLook(m: Pick<Marker, 'kind' | 'grey'>, age: number) {
  const t = Math.min(1, Math.max(0, age / CLIENT.markerMs));
  return {
    color: m.grey ? CLIENT.orderColors.grey : CLIENT.orderColors[m.kind],
    scale: 0.9 + Math.min(1, age / 250) * 0.4 - t * 0.2,
    opacity: t < 0.6 ? 0.95 : 0.95 * (1 - (t - 0.6) / 0.4),
  };
}
