import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';
import { CLIENT, NAV, OrderCode, type ViewEntity } from '@siege/shared';
import { MarkerBoard, markerLook, markerShape } from '../game/markers';
import { OrderTracker, buildOrderLines } from '../game/orderTracker';
import { smoothStep, turnToward } from '../render/entities/smoothing';
import { applyFlash, clearFlash } from '../render/entities/hitFlash';
import { ringRadius } from '../render/ringRadius';
import { InterpolationBuffer } from '../net/interp';

const ent = (type: string, kind: ViewEntity['kind'] = 'Unit') =>
  ({ id: 1, kind, type, x: 0, z: 0 }) as unknown as ViewEntity;
const ord = (kind: number, id: number, queued = 0, target = 0) => ({ kind, id, queued, target });

describe('K1 order markers', () => {
  it('colour by kind, a crosshair for Attack, grey on reject or approx', () => {
    const b = new MarkerBoard();
    const k = b.add('move', 10, 20, 0);
    expect(markerLook(b.active(0)[0]!, 0).color).toBe(CLIENT.orderColors.move);
    expect(markerLook({ kind: 'fight', grey: false }, 0).color).toBe(CLIENT.orderColors.fight);
    expect(markerLook({ kind: 'patrol', grey: false }, 0).color).toBe(CLIENT.orderColors.patrol);
    expect(markerLook({ kind: 'guard', grey: false }, 0).color).toBe(CLIENT.orderColors.guard);
    expect(markerShape('attack')).toBe('cross');
    expect(markerShape('move')).toBe('ring');
    b.grey(k, 'Invalid target point');
    const m = b.active(1)[0]!;
    expect(markerLook(m, 1).color).toBe(CLIENT.orderColors.grey);
    expect(m.reason).toBe('Invalid target point');
    expect([m.x, m.z]).toEqual([10, 20]);
    // approx: grey and moved to the resolved point
    const k2 = b.add('fight', 1, 1, 2);
    b.grey(k2, 'unreachable', { x: 5, z: 6 });
    const m2 = b.active(3).find((x) => x.key === k2)!;
    expect([m2.x, m2.z, m2.grey]).toEqual([5, 6, true]);
  });
  it('markers expire after markerMs', () => {
    const b = new MarkerBoard();
    b.add('move', 0, 0, 100);
    expect(b.active(100 + CLIENT.markerMs - 1)).toHaveLength(1);
    expect(b.active(100 + CLIENT.markerMs)).toHaveLength(0);
  });
});

describe('K2 order lines', () => {
  const none = () => null;
  it('a unit is joined to every point of its queue, coloured per order', () => {
    const t = new OrderTracker();
    t.record([1], { id: 5, kind: 'move', points: [{ x: 10, z: 0 }], targetId: 0 }, false);
    t.record([1], { id: 6, kind: 'fight', points: [{ x: 10, z: 10 }], targetId: 0 }, true);
    const segs = buildOrderLines([{ id: 1, x: 0, z: 0, ord: ord(OrderCode.MOVE, 5, 1) }], t, none);
    expect(segs).toEqual([
      { x0: 0, z0: 0, x1: 10, z1: 0, color: CLIENT.orderColors.move },
      { x0: 10, z0: 0, x1: 10, z1: 10, color: CLIENT.orderColors.fight },
    ]);
  });
  it('a plain order replaces the queue, Shift appends (≤ 16)', () => {
    const t = new OrderTracker();
    const o = (id: number) => ({ id, kind: 'move' as const, points: [], targetId: 0 });
    t.record([1], o(1), false);
    t.record([1], o(2), true);
    expect(t.queueOf(1).map((x) => x.id)).toEqual([1, 2]);
    t.record([1], o(3), false);
    expect(t.queueOf(1).map((x) => x.id)).toEqual([3]);
    for (let i = 0; i < 20; i++) t.record([1], o(10 + i), true);
    expect(t.queueOf(1)).toHaveLength(16);
  });
  it('more than 20 units: one line per group from the group centre', () => {
    const t = new OrderTracker();
    const units = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      x: i,
      z: 0,
      ord: ord(OrderCode.MOVE, 7),
    }));
    t.record(
      units.map((u) => u.id),
      { id: 7, kind: 'move', points: [{ x: 50, z: 50 }], targetId: 0 },
      false,
    );
    const segs = buildOrderLines(units, t, none);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.x0).toBeCloseTo(14.5);
    expect(buildOrderLines(units.slice(0, 20), t, none)).toHaveLength(20);
  });
  it('reconcile drops finished orders and forgets units without an order', () => {
    const t = new OrderTracker();
    const o = (id: number) => ({ id, kind: 'move' as const, points: [], targetId: 0 });
    t.record([1, 2], o(1), false);
    t.record([1, 2], o(2), true);
    t.reconcile(
      new Map([
        [1, { ord: ord(1, 2, 0) }],
        [2, {}],
      ]),
    );
    expect(t.queueOf(1).map((x) => x.id)).toEqual([2]);
    expect(t.queueOf(2)).toHaveLength(0);
  });
  it('Attack lines follow the target; orders not issued here come from the snapshot', () => {
    const t = new OrderTracker();
    const segs = buildOrderLines(
      [{ id: 1, x: 0, z: 0, ord: ord(OrderCode.ATTACK, 3, 0, 99) }],
      t,
      (id) => (id === 99 ? { x: 4, z: 3 } : null),
    );
    expect(segs).toEqual([{ x0: 0, z0: 0, x1: 4, z1: 3, color: CLIENT.orderColors.attack }]);
  });
});

describe('K4 selection rings and health bars', () => {
  it('ring radius follows the unit collision radius', () => {
    const size = () => ({ w: 2, d: 2 });
    expect(ringRadius(ent('swordsman'), size)).toBeCloseTo(NAV.radius.infantry + CLIENT.ringMargin);
    expect(ringRadius(ent('troll'), size)).toBeCloseTo(NAV.radius.troll + CLIENT.ringMargin);
    expect(ringRadius(ent('siegeTower'), size)).toBeGreaterThan(ringRadius(ent('ram'), size));
    expect(ringRadius(ent('knight', 'Hero'), size)).toBeCloseTo(
      NAV.radius.hero + CLIENT.ringMargin,
    );
  });
});

describe('K5 smoothing and interpolation', () => {
  it('renders 100 ms behind the newest snapshot', () => {
    expect(CLIENT.interpDelayMs).toBe(100);
    const b = new InterpolationBuffer(50);
    const e = (x: number) => ({ id: 1, x, y: 0, z: 0, yaw: 0 }) as unknown as ViewEntity;
    b.push(1, [e(0)], 0);
    b.push(2, [e(1)], 50);
    b.push(3, [e(2)], 100);
    // At local time 100 the render time is tick 1 → x = 0.
    expect(b.sample(100)[0]!.x).toBeCloseTo(0);
  });
  it('a correction glides: monotone, no overshoot, converges', () => {
    const s = { x: 0, z: 0, vx: 0, vz: 0 };
    let last = 0;
    for (let i = 0; i < 120; i++) {
      expect(smoothStep(s, 1, 0, 1 / 60)).toBe(false);
      expect(s.x).toBeGreaterThanOrEqual(last);
      expect(s.x).toBeLessThanOrEqual(1 + 1e-9);
      last = s.x;
    }
    expect(s.x).toBeGreaterThan(0.999);
  });
  it('a jump above 3 m snaps', () => {
    const s = { x: 0, z: 0, vx: 1, vz: 0 };
    expect(smoothStep(s, CLIENT.snapDistM + 0.1, 0, 1 / 60)).toBe(true);
    expect([s.x, s.vx]).toEqual([CLIENT.snapDistM + 0.1, 0]);
    expect(smoothStep(s, s.x + 2.9, 0, 1 / 60)).toBe(false);
  });
  it('facing turns by at most turnRate along the shortest arc', () => {
    expect(turnToward(0, 1, 0.2)).toBeCloseTo(0.2);
    expect(turnToward(0, 0.1, 0.2)).toBeCloseTo(0.1);
    // 350° → 10° is a 20° turn through 0, not 340° back
    const a = (350 * Math.PI) / 180;
    const b = (10 * Math.PI) / 180;
    expect(turnToward(a, b, 0.1)).toBeCloseTo(a + 0.1);
    expect(turnToward(b, a, 0.1)).toBeCloseTo(b - 0.1);
  });
});

describe('K6 combat readability', () => {
  it('hit flash swaps the material for hitFlashMs and restores it', () => {
    expect(CLIENT.hitFlashMs).toBe(80);
    expect(CLIENT.deathMs).toBe(400);
    const mat = new MeshStandardMaterial({ color: 0x3366ff });
    const mesh = new Mesh(new BoxGeometry(), mat);
    const store = applyFlash(mesh);
    const flash = mesh.material as MeshStandardMaterial;
    expect(flash).not.toBe(mat);
    expect(flash.emissive.getHex()).toBe(0xffffff);
    // the shared source material is untouched
    expect(mat.emissive.getHex()).toBe(0);
    clearFlash(store);
    expect(mesh.material).toBe(mat);
  });
});
