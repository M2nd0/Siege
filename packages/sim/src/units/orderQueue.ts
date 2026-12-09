import {
  FIRE_STANCES,
  MOVE_STANCES,
  ORDERS,
  type EntityId,
  type FireStance,
  type FormationSpec,
  type Layer,
  type MoveStance,
  type Vec2,
} from '@siege/shared';
import { canEverAttack } from '../combat/targeting';
import { isStructureTargetable } from '../structures/structures';
import type { StructureEntity, UnitEntity, UnitOrder, UnitOrderKind } from '../world/entities';
import { emit, type World } from '../world/world';
import type { OrderResult } from '../world/events';
import { planFormation } from './formation';
import { planGroupMove, startGoalMove } from './groupOrder';
import { orderMove } from './orders';
import { breachers, findBreach } from './breach';

/**
 * Per-unit order queue (UNIT_CONTROL v1.2 §3, O1, O4, O5). A command issues one order id to a
 * whole group; every unit stores its own copy. The first entry is the running order; the
 * movement code (`goalMove`, A* paths for layer changes) executes it, this module starts,
 * advances and ends orders and reports their results.
 */

export type IssueKind = 'move' | 'fight' | 'attack' | 'patrol' | 'guard';

export interface IssueSpec {
  kind: IssueKind;
  x?: number;
  z?: number;
  layer?: Layer;
  targetId?: EntityId;
  /** Append to the queue (Shift) instead of replacing it. */
  queue?: boolean;
  fullSpeed?: boolean;
  /** Patrol: corners after the first point. */
  points?: readonly Vec2[];
  /** F1: Move / Fight to a dragged line (x, z = its midpoint). */
  formation?: FormationSpec;
}

export interface IssueResult {
  ok: boolean;
  reason?: string;
  orderId: number;
  /** Units that took the order. */
  count: number;
  unitIds: EntityId[];
  /** M6: the first unit's target had to be moved; the marker belongs here. */
  approx?: { x: number; z: number };
}

const holdMode = (u: UnitEntity): 'hold' | 'idle' =>
  u.stance.move === 'holdPosition' ? 'hold' : 'idle';

function newOrder(world: World, id: number, kind: UnitOrderKind, spec: IssueSpec): UnitOrder {
  return {
    id,
    kind,
    x: spec.x ?? 0,
    z: spec.z ?? 0,
    layer: spec.layer ?? 0,
    targetId: spec.targetId ?? 0,
    fullSpeed: spec.fullSpeed ?? false,
    plan: null,
    started: false,
    points: [],
    pointIdx: 0,
    offX: 0,
    offZ: 0,
    nextTick: world.tick,
    issuedTick: world.tick,
  };
}

/** Ends one order of a unit and tells its owner (O4). */
function report(world: World, u: UnitEntity, o: UnitOrder, result: OrderResult): void {
  emit(world, {
    t: 'order_result',
    id: u.id,
    side: u.side,
    result,
    ...(result === 'blocked' ? { cause: u.move.blockCause } : {}),
    orderId: o.id,
    kind: o.kind,
    x: u.pos.x,
    z: u.pos.z,
  });
}

/** Stops whatever the movement code is doing and leaves the unit idle (or holding). */
function settle(u: UnitEntity): void {
  const m = u.move;
  m.goal = null;
  m.path = null;
  m.pathIdx = 0;
  m.route = null;
  m.engage = false;
  m.obstructionId = 0;
  m.ended = null;
  m.mode = holdMode(u);
}

/** Cancels every order of a unit (replace without Shift, Stop, Hold). */
export function cancelOrders(world: World, u: UnitEntity): void {
  for (const o of u.orders) report(world, u, o, 'cancelled');
  u.orders = [];
  settle(u);
  u.combat.forced = false;
}

/** Plans a single unit's move to a point (queued orders re-plan when they start). */
function planOne(world: World, u: UnitEntity, x: number, z: number, fullSpeed: boolean) {
  const gp = planGroupMove(world, [u], x, z, { fullSpeed });
  return gp.plans.get(u.id) ?? null;
}

/** Starts the head order of a unit on the movement primitives. */
function startHead(world: World, u: UnitEntity): boolean {
  const o = u.orders[0];
  if (!o) return true;
  o.started = true;
  const m = u.move;
  switch (o.kind) {
    case 'move':
    case 'fight': {
      const engage = o.kind === 'fight';
      u.combat.forced = false;
      if (o.layer === 0 && u.layer === 0 && !m.link) {
        let plan = o.plan;
        if (plan) {
          // The unit may have changed region since the order was queued.
          const comps = world.navq.components(u.side);
          const N = world.nav.size;
          const here = comps[Math.floor(u.pos.z) * N + Math.floor(u.pos.x)] ?? 0;
          if (here === 0 || comps[plan.cell] !== here) plan = null;
          // An approximate target (walls in the way) is resolved again: they may have fallen.
          else if (plan.approx && world.tick !== o.issuedTick) plan = null;
        }
        plan ??= planOne(world, u, o.x, o.z, o.fullSpeed);
        startGoalMove(world, u, plan, engage);
        return plan !== null;
      } else if (!orderMove(world, u, o.x, o.z, o.layer, engage)) {
        m.ended = 'blocked';
        m.blockCause = 'unreachable';
        m.mode = 'idle';
        return false;
      }
      return true;
    }
    case 'attack': {
      const t = world.entities.get(o.targetId as EntityId);
      settle(u);
      if (!t || !t.alive || t.side === u.side || !u.attack || !canEverAttack(u, t)) {
        u.combat.forced = false;
        return false;
      }
      u.combat.targetId = o.targetId;
      u.combat.forced = true;
      m.mode = 'idle';
      return true;
    }
    case 'patrol':
      return startPatrolLeg(world, u, o);
    case 'guard':
      settle(u);
      u.combat.forced = false;
      o.nextTick = world.tick;
      m.mode = 'idle';
      return true;
  }
}

function patrolCorner(o: UnitOrder): Vec2 {
  const p = o.points[o.pointIdx % o.points.length]!;
  return { x: p.x + o.offX, z: p.z + o.offZ };
}

function startPatrolLeg(world: World, u: UnitEntity, o: UnitOrder): boolean {
  const c = patrolCorner(o);
  u.combat.forced = false;
  if (u.layer === 0 && !u.move.link) {
    const plan = planOne(world, u, c.x, c.z, o.fullSpeed);
    startGoalMove(world, u, plan, true);
    return plan !== null;
  }
  if (!orderMove(world, u, c.x, c.z, 0, true)) {
    u.move.ended = 'blocked';
    u.move.blockCause = 'unreachable';
    u.move.mode = 'idle';
    return false;
  }
  return true;
}

/**
 * Issues one order to a group (O1): without `queue` the queues are replaced, with it the order
 * is appended. Every unit that took it gets the same order id. Targets must be validated by
 * the caller (ownership, visibility); unreachable points are resolved here (M6).
 */
export function issueOrder(
  world: World,
  units: readonly UnitEntity[],
  spec: IssueSpec,
): IssueResult {
  const sorted = [...units].sort((a, b) => a.id - b.id);
  const id = world.nextOrderId;
  let pool = sorted;
  if (spec.queue) {
    pool = sorted.filter((u) => u.orders.length < ORDERS.maxQueue);
    if (pool.length === 0)
      return { ok: false, reason: 'queue_full', orderId: 0, count: 0, unitIds: [] };
  }
  if (spec.kind === 'guard') pool = pool.filter((u) => u.id !== spec.targetId);
  if (pool.length === 0) return { ok: false, reason: 'target', orderId: 0, count: 0, unitIds: [] };

  let approx: { x: number; z: number } | undefined;
  const made = new Map<number, UnitOrder>();
  /** Orders queued right after a unit's new order (breach: Attack, then the Fight again). */
  const after = new Map<number, UnitOrder[]>();
  if (spec.kind === 'move' || spec.kind === 'fight') {
    if (spec.layer === 1) {
      // Wall-walk targets use the single-unit layer path (A* only for layer changes).
      for (const u of pool) made.set(u.id, newOrder(world, id, spec.kind, spec));
    } else {
      const gp = spec.formation
        ? planFormation(world, pool, spec.formation, { fullSpeed: spec.fullSpeed })
        : planGroupMove(world, pool, spec.x!, spec.z!, { fullSpeed: spec.fullSpeed });
      if (gp.approx) approx = gp.point;
      for (const u of pool) {
        const plan = gp.plans.get(u.id);
        if (plan === null) continue; // boxed in: this unit cannot go anywhere
        const o = newOrder(world, id, spec.kind, spec);
        o.plan = plan ?? null;
        made.set(u.id, o);
      }
      if (spec.kind === 'fight') planBreach(world, pool, spec, id, made, after);
    }
  } else if (spec.kind === 'patrol') {
    const pts = [{ x: spec.x!, z: spec.z! }, ...(spec.points ?? [])].slice(
      0,
      ORDERS.maxPatrolPoints,
    );
    let cx = 0;
    let cz = 0;
    for (const u of pool) {
      cx += u.pos.x;
      cz += u.pos.z;
    }
    cx /= pool.length;
    cz /= pool.length;
    for (const u of pool) {
      const o = newOrder(world, id, 'patrol', spec);
      // The group's start spot closes the loop; every leg keeps the unit's offset from the
      // group centre (capped, so a scattered selection does not stay scattered).
      o.points = [...pts, { x: cx, z: cz }];
      let ox = u.pos.x - cx;
      let oz = u.pos.z - cz;
      const len = Math.hypot(ox, oz);
      if (len > ORDERS.patrolMaxOffset) {
        ox = (ox / len) * ORDERS.patrolMaxOffset;
        oz = (oz / len) * ORDERS.patrolMaxOffset;
      }
      o.offX = ox;
      o.offZ = oz;
      made.set(u.id, o);
    }
  } else {
    pool.forEach((u, i) => {
      const o = newOrder(world, id, spec.kind, spec);
      o.pointIdx = i; // guard slot
      made.set(u.id, o);
    });
  }
  if (made.size === 0) {
    return { ok: false, reason: 'no_path', orderId: 0, count: 0, unitIds: [], approx };
  }
  world.nextOrderId++;
  for (const u of pool) {
    const o = made.get(u.id);
    if (!o) continue;
    const more = after.get(u.id) ?? [];
    if (!spec.queue) {
      for (const old of u.orders) report(world, u, old, 'cancelled');
      u.orders = [o, ...more];
      if (!startHead(world, u)) {
        // Cannot start (no path): the unit takes no order and stays put.
        u.orders = [];
        settle(u);
        made.delete(u.id);
      }
    } else {
      u.orders.push(o, ...more.slice(0, Math.max(0, ORDERS.maxQueue - u.orders.length - 1)));
      if (u.orders.length === 1 + more.length && !startHead(world, u)) {
        u.orders = [];
        settle(u);
        made.delete(u.id);
      }
    }
  }
  if (made.size === 0) {
    return { ok: false, reason: 'no_path', orderId: 0, count: 0, unitIds: [], approx };
  }
  emit(world, {
    t: 'order_issued',
    side: pool[0]!.side,
    orderId: id,
    kind: spec.kind,
    x: spec.x ?? 0,
    z: spec.z ?? 0,
    targetId: spec.targetId ?? 0,
    count: made.size,
    queue: spec.queue === true,
  });
  return {
    ok: true,
    orderId: id,
    count: made.size,
    unitIds: [...made.keys()] as EntityId[],
    approx,
  };
}

/**
 * U4 extra 1: a Fight whose direct route is cut by an enemy wall or gate. The breaching
 * units (see `breach.ts`) walk to the structure, attack it, and then take up the Fight to
 * the original point again (queued behind, same order id).
 */
function planBreach(
  world: World,
  pool: readonly UnitEntity[],
  spec: IssueSpec,
  id: number,
  made: Map<number, UnitOrder>,
  after: Map<number, UnitOrder[]>,
): void {
  const ground = pool.filter((u) => u.layer === 0 && !u.move.link && made.has(u.id));
  if (ground.length === 0) return;
  let cx = 0;
  let cz = 0;
  for (const u of ground) {
    cx += u.pos.x;
    cz += u.pos.z;
  }
  // Start from the unit nearest the group centre (the centre itself may be blocked).
  cx /= ground.length;
  cz /= ground.length;
  let lead = ground[0]!;
  for (const u of ground) {
    if (Math.hypot(u.pos.x - cx, u.pos.z - cz) < Math.hypot(lead.pos.x - cx, lead.pos.z - cz))
      lead = u;
  }
  const bp = findBreach(world, lead.side, lead.pos.x, lead.pos.z, spec.x!, spec.z!);
  // Only gates are breached automatically; walls need an explicit Attack order.
  if (!bp || !bp.structure.gate) return;
  const crew = breachers(ground, bp);
  if (crew.length === 0) return;
  const gp = planGroupMove(world, crew, bp.stand.x, bp.stand.z, { fullSpeed: spec.fullSpeed });
  for (const u of crew) {
    const plan = gp.plans.get(u.id);
    if (!plan) continue;
    const walk = newOrder(world, id, 'fight', { ...spec, x: bp.stand.x, z: bp.stand.z });
    walk.plan = plan;
    made.set(u.id, walk);
    const hit = newOrder(world, id, 'attack', { kind: 'attack', targetId: bp.structure.id });
    const resume = newOrder(world, id, 'fight', spec);
    after.set(u.id, [hit, resume]);
  }
}

/** Stop (S): clears the queue and halts, keeping the stances (§3). */
export function stopOrders(world: World, units: readonly UnitEntity[]): void {
  for (const u of units) {
    cancelOrders(world, u);
    u.combat.targetId = 0;
  }
}

/**
 * Hold (H): toggles the Hold Position stance of the group. Switching it on cancels the
 * queues; switching it off (every unit was holding) lets the units move and chase again.
 */
export function toggleHold(world: World, units: readonly UnitEntity[]): void {
  const allHolding = units.every((u) => u.stance.move === 'holdPosition');
  for (const u of units) {
    if (allHolding) {
      u.stance.move = 'maneuver';
      if (u.move.mode === 'hold') u.move.mode = 'idle';
    } else {
      cancelOrders(world, u);
      u.stance.move = 'holdPosition';
      u.move.mode = 'hold';
    }
  }
}

/** `setStance` (O5): fire and/or move state of a group. Both persist across orders. */
export function setStance(
  world: World,
  units: readonly UnitEntity[],
  fire?: FireStance,
  move?: MoveStance,
): boolean {
  if (fire !== undefined && !FIRE_STANCES.includes(fire)) return false;
  if (move !== undefined && !MOVE_STANCES.includes(move)) return false;
  for (const u of units) {
    if (fire) u.stance.fire = fire;
    if (move) {
      u.stance.move = move;
      if (move === 'holdPosition') {
        if (u.orders.length === 0) u.move.mode = 'hold';
      } else if (u.move.mode === 'hold' && u.orders.length === 0) {
        u.move.mode = 'idle';
      }
    }
  }
  void world;
  return true;
}

/**
 * Where guard number `slot` stands: `ORDERS.guardOffset` behind the guarded unit (opposite its
 * facing), three abreast, further rows behind.
 */
function guardSpot(t: { pos: { x: number; z: number }; rot: number }, slot: number): Vec2 {
  // `yawOf(v)` = atan2(x, z) in this sim: facing = (sin yaw, cos yaw), right = (cos yaw, -sin yaw).
  const fx = Math.sin(t.rot);
  const fz = Math.cos(t.rot);
  const row = Math.floor(slot / 3);
  const col = slot % 3;
  const lat = col === 0 ? 0 : col === 1 ? -1 : 1;
  const back = ORDERS.guardOffset + row * ORDERS.guardSpacing;
  const side = lat * ORDERS.guardSpacing;
  return { x: t.pos.x - fx * back + fz * side, z: t.pos.z - fz * back - fx * side };
}

/**
 * The head order could not start: an Attack whose target is already gone ends `targetDead`
 * (O4; e.g. a queued breach Attack on a gate that fell meanwhile), anything else `blocked`.
 */
function failStart(world: World, u: UnitEntity): void {
  const o = u.orders[0]!;
  if (o.kind === 'attack') {
    const t = world.entities.get(o.targetId as EntityId);
    if (!t || !t.alive || (t.kind === 'Structure' && !isStructureTargetable(t))) {
      finish(world, u, 'targetDead');
      return;
    }
  }
  u.move.blockCause = 'unreachable';
  finish(world, u, 'blocked');
}

function finish(world: World, u: UnitEntity, result: OrderResult): void {
  const o = u.orders.shift()!;
  report(world, u, o, result);
  u.move.ended = null;
  if (u.orders.length > 0) {
    if (!startHead(world, u)) failStart(world, u);
    return;
  }
  // Queue empty: keep the unit where it is; an Attack falls back to idle auto-targeting.
  settle(u);
  u.combat.forced = false;
}

/**
 * Advances every unit's queue (once per tick, before targeting and movement): ends finished
 * orders, starts the next one, keeps guards and patrols going.
 */
export function updateOrders(world: World): void {
  const now = world.tick;
  for (const u of world.units) {
    if (!u.alive || u.orders.length === 0) continue;
    // A unit that joined a wave or went underground follows that system, not its queue.
    if (u.waveId !== 0 || u.underground) {
      cancelOrders(world, u);
      continue;
    }
    const o = u.orders[0]!;
    if (!o.started) {
      if (!startHead(world, u)) failStart(world, u);
      continue;
    }
    const m = u.move;
    switch (o.kind) {
      case 'move':
      case 'fight': {
        if (m.mode === 'goal' || m.mode === 'path' || m.link) break;
        finish(world, u, m.ended ?? 'done');
        break;
      }
      case 'attack': {
        const t = world.entities.get(o.targetId as EntityId);
        if (!t || !t.alive || !u.combat.forced || u.combat.targetId !== o.targetId) {
          finish(world, u, 'targetDead');
        }
        break;
      }
      case 'patrol': {
        if (m.mode === 'goal' || m.mode === 'path' || m.link) break;
        if (m.ended === 'blocked') report(world, u, o, 'blocked');
        m.ended = null;
        o.pointIdx = (o.pointIdx + 1) % o.points.length;
        startPatrolLeg(world, u, o);
        break;
      }
      case 'guard':
        updateGuard(world, u, o, now);
        break;
    }
  }
}

function updateGuard(world: World, u: UnitEntity, o: UnitOrder, now: number): void {
  const t = world.entities.get(o.targetId as EntityId);
  if (!t || !t.alive || (t.kind !== 'Unit' && t.kind !== 'Hero') || t.side !== u.side) {
    finish(world, u, 'targetDead');
    return;
  }
  const m = u.move;
  // Defend: whoever hit the guarded unit lately is attacked (unless the stance forbids it).
  if (
    t.kind === 'Unit' &&
    u.attack &&
    !u.combat.forced &&
    u.stance.fire !== 'holdFire' &&
    now - t.combat.lastHitTick <= ORDERS.guardDefendTicks
  ) {
    const foe = world.entities.get(t.combat.lastHitBy as EntityId);
    if (foe && foe.alive && foe.side !== u.side && canEverAttack(u, foe)) {
      u.combat.targetId = foe.id;
      u.combat.forced = true;
    }
  }
  if (u.combat.forced) return; // fighting; the spot is taken up again afterwards
  if ((now + u.id) % ORDERS.guardRepathTicks !== 0 && m.mode !== 'idle') return;
  const spot = guardSpot(t, o.pointIdx);
  const dx = spot.x - u.pos.x;
  const dz = spot.z - u.pos.z;
  const away = Math.hypot(dx, dz);
  const heading = m.goal ? Math.hypot(m.goal.sx - spot.x, m.goal.sz - spot.z) : Infinity;
  if (m.mode === 'goal' && heading < 2) return;
  if (m.mode === 'idle' && away <= ORDERS.guardFollowDist) return;
  if (m.mode !== 'idle' && m.mode !== 'goal') return;
  if (u.layer !== 0 || m.link) return;
  startGoalMove(world, u, planOne(world, u, spot.x, spot.z, false), true);
}

/** Rally point of a production building (§7): the order its units get on spawn. */
export function giveSpawnOrder(
  world: World,
  u: UnitEntity,
  rally: NonNullable<StructureEntity['rally']>,
): void {
  issueOrder(world, [u], { kind: rally.kind, x: rally.x, z: rally.z, queue: false });
}

/** Single-unit Attack order (tests, tools): false when the target cannot be attacked. */
export function orderAttackTarget(world: World, u: UnitEntity, targetId: EntityId): boolean {
  const t = world.entities.get(targetId);
  if (!t || !t.alive || t.side === u.side || !u.attack || !canEverAttack(u, t)) return false;
  return issueOrder(world, [u], { kind: 'attack', targetId }).ok;
}
