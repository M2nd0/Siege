import type { UnitType } from '@siege/shared';

interface QueueItemView {
  buildingId: number;
  unitType: UnitType;
  progress: number;
}

/** Queue of one unit type over all buildings: count and progress of the unit in training. */
export function queueOf(
  queue: readonly QueueItemView[] | undefined,
  type: UnitType,
): { count: number; progress: number } {
  let count = 0;
  let progress = 0;
  for (const q of queue ?? []) {
    if (q.unitType !== type) continue;
    count++;
    progress = Math.max(progress, q.progress);
  }
  return { count, progress };
}

/** Round badge on a tile: queued count in the middle, ring drains like a cast timer. */
export function QueueRing({ count, progress }: { count: number; progress: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="hud-qring"
      data-testid="queue-ring"
      style={{ ['--rem' as string]: String(1 - progress) }}
    >
      <b>{count}</b>
    </span>
  );
}

/** Newest queued item of a type (what right-click removes). */
export function newestOf(
  queue: readonly QueueItemView[] | undefined,
  type: UnitType,
): QueueItemView | null {
  for (let i = (queue?.length ?? 0) - 1; i >= 0; i--)
    if (queue![i]!.unitType === type) return queue![i]!;
  return null;
}
