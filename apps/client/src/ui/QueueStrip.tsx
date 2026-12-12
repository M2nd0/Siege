import type { EntityId } from '@siege/shared';
import { useGame } from './context';
import { Icon, iconOf } from './Icon';
import { nameOf } from './names';

/**
 * Purchase queue (v1.1 §3.3): icons with a count in FIFO order; right-click cancels one item.
 * `buildingId` limits it to one production building.
 */
export function QueueStrip({ buildingId }: { buildingId?: EntityId }) {
  const g = useGame();
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h) return null;
  const rows: { b: EntityId | 0; type: string; n: number }[] = [];
  for (const q of h.queue) {
    if (buildingId !== undefined && q.buildingId !== (buildingId as number)) continue;
    const b = q.buildingId as EntityId | 0;
    const row = rows.find((r) => r.b === b && r.type === q.unitType);
    if (row) row.n++;
    else rows.push({ b, type: q.unitType, n: 1 });
  }
  if (rows.length === 0) return null;
  return (
    <div className="hud-queue" data-testid="queue-strip">
      <span className="ui-label">Queue</span>
      {rows.map((r) => (
        <button
          key={`${r.b}:${r.type}`}
          type="button"
          className="hud-seltype hud-queueitem"
          data-testid={`queue-${r.type}`}
          title={`${nameOf(r.type)} ×${r.n} — right-click: cancel one`}
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => {
            e.preventDefault();
            c.cancelQueued(r.b, r.type as never);
          }}
        >
          {iconOf(r.type) && <Icon name={iconOf(r.type)!} />}
          <span className="hud-seltype-n">{r.n}</span>
        </button>
      ))}
    </div>
  );
}
