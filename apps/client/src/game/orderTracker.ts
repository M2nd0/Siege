/**
 * Client-side record of the orders this player issued (UNIT_CONTROL v1.2 K1, K2). The snapshot
 * only carries each own unit's current order (kind, id, queue length, target), so the client
 * remembers what it sent and reconciles with the snapshot: a unit whose current order id moved
 * on drops the finished orders, a unit without an order forgets all. Pure, no DOM.
 */
import { CLIENT, OrderCode, type Vec2, type ViewEntity } from '@siege/shared';

export type OrderName = 'move' | 'fight' | 'attack' | 'patrol' | 'guard';

export interface LocalOrder {
  /** Server order id (`CommandResult.orderId`); wraps at 16 bit in snapshots. */
  id: number;
  kind: OrderName;
  /** Move / Fight point, or the Patrol corners. Empty for Attack / Guard. */
  points: Vec2[];
  /** Attack / Guard target, 0 = none. */
  targetId: number;
}

export interface LineSeg {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  color: number;
}

const CODE_NAME: Record<number, OrderName> = {
  [OrderCode.MOVE]: 'move',
  [OrderCode.FIGHT]: 'fight',
  [OrderCode.ATTACK]: 'attack',
  [OrderCode.PATROL]: 'patrol',
  [OrderCode.GUARD]: 'guard',
};

export const orderColor = (kind: OrderName): number => CLIENT.orderColors[kind];

export class OrderTracker {
  private readonly queues = new Map<number, LocalOrder[]>();

  /** An accepted order for `unitIds`; `queue` appends (Shift), otherwise it replaces. */
  record(unitIds: readonly number[], o: LocalOrder, queue: boolean, maxQueue = 16): void {
    for (const id of unitIds) {
      const q = queue ? (this.queues.get(id) ?? []) : [];
      q.push(o);
      if (q.length > maxQueue) q.length = maxQueue;
      this.queues.set(id, q);
    }
  }

  /** Stop / Hold: the queue is gone. */
  clear(unitIds: readonly number[]): void {
    for (const id of unitIds) this.queues.delete(id);
  }

  queueOf(id: number): readonly LocalOrder[] {
    return this.queues.get(id) ?? [];
  }

  /** Matches the local queues with the snapshot (`latest` = current own entities). */
  reconcile(latest: ReadonlyMap<number, Pick<ViewEntity, 'ord'>>): void {
    for (const [id, q] of this.queues) {
      const e = latest.get(id);
      if (!e || !e.ord) {
        this.queues.delete(id);
        continue;
      }
      const head = e.ord.id & 0xffff;
      const i = q.findIndex((o) => (o.id & 0xffff) === head);
      if (i > 0) q.splice(0, i);
      // The server holds `queued` more orders behind the current one.
      if (q.length > e.ord.queued + 1) q.length = e.ord.queued + 1;
    }
  }

  /**
   * The order list of a unit for drawing: the tracked queue, or - when the client did not issue
   * the current order (other client, bot) - one synthetic entry from the snapshot's kind / target.
   */
  ordersFor(e: { id: number; ord?: ViewEntity['ord'] }): readonly LocalOrder[] {
    const q = this.queues.get(e.id);
    if (q && q.length > 0) return q;
    if (!e.ord) return [];
    const kind = CODE_NAME[e.ord.kind];
    return kind ? [{ id: e.ord.id, kind, points: [], targetId: e.ord.target }] : [];
  }
}

/** Points an order leads to, in order (Attack / Guard: the target's current position). */
export function orderPoints(o: LocalOrder, pos: (id: number) => Vec2 | null): Vec2[] {
  if (o.kind === 'attack' || o.kind === 'guard') {
    const p = o.targetId ? pos(o.targetId) : null;
    return p ? [p] : [];
  }
  return o.points;
}

export interface LineUnit {
  id: number;
  x: number;
  z: number;
  ord?: ViewEntity['ord'];
}

/**
 * K2: line segments for the selected units. Each unit (or, above `groupMin` selected units, the
 * centre of each group of units sharing the same queue) is joined to its order points through its
 * whole queue. The caller picks the units: the selection, or every own unit while Shift is held.
 */
export function buildOrderLines(
  units: readonly LineUnit[],
  tracker: OrderTracker,
  pos: (id: number) => Vec2 | null,
  groupMin: number = CLIENT.orderLineGroupMin,
): LineSeg[] {
  const out: LineSeg[] = [];
  const grouped = units.length > groupMin;
  const groups = new Map<
    string,
    { sx: number; sz: number; n: number; orders: readonly LocalOrder[] }
  >();
  for (const u of units) {
    const orders = tracker.ordersFor(u);
    if (orders.length === 0) continue;
    if (!grouped) {
      addPolyline(out, u.x, u.z, orders, pos);
      continue;
    }
    const key = orders.map((o) => o.id).join(',');
    const g = groups.get(key) ?? { sx: 0, sz: 0, n: 0, orders };
    g.sx += u.x;
    g.sz += u.z;
    g.n++;
    groups.set(key, g);
  }
  for (const g of groups.values()) addPolyline(out, g.sx / g.n, g.sz / g.n, g.orders, pos);
  return out;
}

function addPolyline(
  out: LineSeg[],
  x: number,
  z: number,
  orders: readonly LocalOrder[],
  pos: (id: number) => Vec2 | null,
): void {
  let cx = x;
  let cz = z;
  for (const o of orders) {
    const color = orderColor(o.kind);
    for (const p of orderPoints(o, pos)) {
      out.push({ x0: cx, z0: cz, x1: p.x, z1: p.z, color });
      cx = p.x;
      cz = p.z;
    }
  }
}
