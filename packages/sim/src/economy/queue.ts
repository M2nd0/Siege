import {
  BUILDINGS,
  ECONOMY,
  GLOBAL,
  REINFORCEMENTS,
  UNIT_STATS,
  WAVES,
  isBuildingType,
  reject,
  type CommandResult,
  type EntityId,
  type Side,
  type UnitType,
} from '@siege/shared';
import { secondsToTicks } from '../time';
import { openSpotNear, spawnGroup } from '../units/guards';
import { giveSpawnOrder } from '../units/orderQueue';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { isFinishedBuilding, refund, spend } from './economy';
import { buildingUnlocks, canBuyUnit, nearestUnlocker, unitCost } from './tech';

/**
 * Purchase queue (v1.1 §3.3). Every unit is produced in `ECONOMY.unitProduceSeconds` (1 s). A
 * building (or the default spawn, `buildingId` 0) is one production lane working its items in
 * FIFO order: the head item is paid as soon as its gold and population room are there, is
 * produced for 1 s and then spawns; gold is not reserved for waiting items. Lanes are unbounded.
 */
export interface QueueItem {
  seq: number;
  side: Side;
  buildingId: EntityId | 0;
  unitType: UnitType;
  /** Tick the unit finishes; 0 while still waiting for its gold (nothing paid yet). */
  endTick: number;
}

export interface QueueState {
  items: QueueItem[];
  nextSeq: number;
}

export const newQueue = (): QueueState => ({ items: [], nextSeq: 1 });

/** Queued items of a side at a building (or the default spawn with 0). */
export const queuedAt = (world: World, side: Side, buildingId: EntityId | 0): QueueItem[] =>
  world.queue.items.filter((q) => q.side === side && q.buildingId === buildingId);

export const queuedCount = (world: World, side: Side): number =>
  world.queue.items.reduce((n, q) => n + (q.side === side ? 1 : 0), 0);

/** Production progress 0..1 of a queue item (0 until it is paid). */
export const produceProgress = (world: World, q: QueueItem): number => {
  if (q.endTick === 0) return 0;
  const total = Math.max(1, secondsToTicks(ECONOMY.unitProduceSeconds));
  return Math.min(1, Math.max(0, 1 - (q.endTick - world.tick) / total));
};

/** Clears the queue of a destroyed or sold building. */
export function clearQueueOf(world: World, buildingId: EntityId): void {
  if (world.queue.items.some((q) => q.buildingId === buildingId)) {
    world.queue.items = world.queue.items.filter((q) => q.buildingId !== buildingId);
  }
}

/**
 * A structure units of `side` can be bought at: a finished own production building, or (DEF)
 * an own reinforcement gate. Null if `id` names nothing usable.
 */
export function spawnBuilding(world: World, side: Side, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  if (!s || s.kind !== 'Structure' || s.side !== side || !s.alive || s.rubble) return null;
  if (s.type === 'reinforcementGate') return side === 'DEF' ? s : null;
  if (!isBuildingType(s.type) || BUILDINGS[s.type].role !== 'production') return null;
  return isFinishedBuilding(s) ? s : null;
}

/** Population of a side's live units by their `pop` (workers cost 0; guards and archers 1). */
function popOf(world: World, side: Side): number {
  let n = 0;
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.side === side) n += e.pop;
  }
  return n;
}

const popRoom = (world: World, side: Side, type: UnitType): boolean =>
  side === 'ATT'
    ? popOf(world, 'ATT') + UNIT_STATS[type].pop <= GLOBAL.maxAttackerPop
    : popOf(world, 'DEF') + 1 <= GLOBAL.maxDefenderGuards;

/**
 * `spawnBuilding` that can also produce `type`: a production building must unlock it (with tech
 * locks on); a reinforcement gate takes any guard.
 */
export function spawnBuildingFor(
  world: World,
  side: Side,
  id: EntityId,
  type: UnitType,
): StructureEntity | null {
  const s = spawnBuilding(world, side, id);
  if (!s || s.type === 'reinforcementGate' || !world.techLocks) return s;
  return buildingUnlocks(s, type) ? s : null;
}

/** Where a unit bought at `buildingId` appears. */
function spawnPoint(world: World, side: Side, buildingId: EntityId | 0): { x: number; z: number } {
  const def = world.map.def;
  if (buildingId === 0) return side === 'ATT' ? def.attackerSpawn : def.defenderSpawn;
  const s = world.entities.get(buildingId) as StructureEntity;
  if (s.type === 'reinforcementGate') return openSpotNear(world, s.pos.x, s.rect.z1 + 1, 'DEF');
  // Just outside the footprint, on the side facing the castle centre.
  const cc = def.castleCenter;
  const dx = cc.x - s.pos.x;
  const dz = cc.z - s.pos.z;
  const len = Math.hypot(dx, dz) || 1;
  const reach = Math.max(s.rect.x1 - s.rect.x0, s.rect.z1 - s.rect.z0) / 2 + 1.5;
  return openSpotNear(world, s.pos.x + (dx / len) * reach, s.pos.z + (dz / len) * reach, side);
}

/**
 * v1.1 §4: with tech locks on, a unit bought at the default spawn appears at the nearest
 * finished building that unlocks it (measured from the side's default spawn point); without one
 * (Guardhouse fallback) at the default spawn.
 */
function resolveSpawn(
  world: World,
  side: Side,
  type: UnitType,
  buildingId: EntityId | 0,
): EntityId | 0 {
  if (buildingId !== 0 || !world.techLocks) return buildingId;
  const def = world.map.def;
  const from = side === 'ATT' ? def.attackerSpawn : def.defenderSpawn;
  return nearestUnlocker(world, side, type, from)?.id ?? 0;
}

function spawnOne(world: World, side: Side, type: UnitType, buildingId: EntityId | 0): EntityId {
  const from = resolveSpawn(world, side, type, buildingId);
  const p = spawnPoint(world, side, from);
  const spread = side === 'ATT' ? WAVES.stagingSpread : REINFORCEMENTS.spawnSpread;
  const u = spawnGroup(world, type, side, p.x, p.z, 1, spread)[0]!;
  // §7: a rally point is an order the new unit executes at once.
  const rally = from === 0 ? null : (world.entities.get(from) as StructureEntity).rally;
  if (rally) giveSpawnOrder(world, u, rally);
  return u.id;
}

/**
 * Buys `count` units: each is queued at `buildingId` (if the lane has room) and spawns after its
 * production time. Ok if at least one unit was queued; `queued` is the number queued.
 */
export function purchase(
  world: World,
  side: Side,
  type: UnitType,
  count: number,
  buildingId: EntityId | 0,
): CommandResult {
  if (!Number.isInteger(count) || count < 1) return reject('count');
  if (!canBuyUnit(world, side, type)) return reject('locked');
  if (buildingId !== 0 && !spawnBuildingFor(world, side, buildingId, type)) return reject('spawn');
  let queued = 0;
  for (let i = 0; i < count; i++) {
    // Population counts the units already waiting in the queues too.
    const waiting = world.queue.items.reduce(
      (n, q) => n + (q.side === side ? (side === 'ATT' ? UNIT_STATS[q.unitType].pop : 1) : 0),
      0,
    );
    const need = side === 'ATT' ? UNIT_STATS[type].pop : 1;
    const cap = side === 'ATT' ? GLOBAL.maxAttackerPop : GLOBAL.maxDefenderGuards;
    if (popOf(world, side) + waiting + need > cap) {
      if (queued === 0) return reject(side === 'ATT' ? 'pop_limit' : 'guard_limit');
      break;
    }
    world.queue.items.push({
      seq: world.queue.nextSeq++,
      side,
      buildingId,
      unitType: type,
      endTick: 0,
    });
    queued++;
  }
  return { ok: true, ids: [], queued };
}

/**
 * Spawns a unit at once, paying now (no production time). Only for wave templates, which top up
 * missing units while sending (DECISIONS, 1 s production); null if gold or population is short.
 */
export function buyInstant(world: World, side: Side, type: UnitType): EntityId | null {
  if (!canBuyUnit(world, side, type) || !popRoom(world, side, type)) return null;
  if (!spend(world, side, unitCost(world, side, type))) return null;
  return spawnOne(world, side, type, 0);
}

/** `cancelQueued{buildingId, unitType?}`: removes the newest matching item (refunds it if already paid). */
export function cancelQueued(
  world: World,
  side: Side,
  buildingId: EntityId | 0,
  unitType?: UnitType,
): CommandResult {
  const items = world.queue.items;
  for (let i = items.length - 1; i >= 0; i--) {
    const q = items[i]!;
    if (q.side !== side || q.buildingId !== buildingId) continue;
    if (unitType !== undefined && q.unitType !== unitType) continue;
    items.splice(i, 1);
    if (q.endTick > 0) refund(world, side, unitCost(world, side, q.unitType));
    return { ok: true };
  }
  return reject('not_found');
}

/** Works every production lane: pays the head item, finishes it after its production time. */
export function processQueues(world: World): void {
  const q = world.queue;
  if (q.items.length === 0) return;
  // Items of buildings that are gone (or no longer finished production) are dropped, and items
  // whose type got locked again (unlocking building destroyed) too (v1.1 §4); paid ones are refunded.
  q.items = q.items.filter((it) => {
    const keep =
      (it.buildingId === 0 || spawnBuilding(world, it.side, it.buildingId)) &&
      canBuyUnit(world, it.side, it.unitType);
    if (!keep && it.endTick > 0) refund(world, it.side, unitCost(world, it.side, it.unitType));
    return keep;
  });
  const ticks = Math.max(1, secondsToTicks(ECONOMY.unitProduceSeconds));
  const seen = new Set<string>();
  for (const it of [...q.items]) {
    const lane = `${it.side}:${it.buildingId}`;
    if (seen.has(lane)) continue; // only the head of a lane is worked
    seen.add(lane);
    if (it.endTick === 0) {
      const cost = unitCost(world, it.side, it.unitType);
      if (world.economy[it.side].gold < cost || !popRoom(world, it.side, it.unitType)) continue;
      spend(world, it.side, cost);
      it.endTick = world.tick + ticks;
    }
    if (world.tick >= it.endTick) {
      q.items.splice(q.items.indexOf(it), 1);
      const id = spawnOne(world, it.side, it.unitType, it.buildingId);
      world.events.push({ t: 'queue_spawn', side: it.side, id, unitType: it.unitType });
    }
  }
}
