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
import { openSpotNear, spawnGroup } from '../units/guards';
import { giveSpawnOrder } from '../units/orderQueue';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { isFinishedBuilding, spend } from './economy';
import { buildingUnlocks, canBuyUnit, nearestUnlocker, unitCost } from './tech';

/**
 * Purchase queue (v1.1 §3.3). Units have no production time: with enough gold they spawn at
 * once, otherwise the order waits in its building's queue (max `queueMaxPerBuilding`). Each
 * tick the queues of a side are worked in global FIFO order: the first item is paid and spawned
 * as soon as its gold is there; gold is never reserved. `buildingId` 0 is the side's default
 * spawn (deploy zone / core).
 */
export interface QueueItem {
  seq: number;
  side: Side;
  buildingId: EntityId | 0;
  unitType: UnitType;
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

function popOf(world: World, side: Side): number {
  let n = 0;
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.side === side) n += side === 'ATT' ? e.pop : 1;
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
 * Buys `count` units: each one spawns now if gold and the population limit allow, otherwise it
 * is queued at `buildingId` (if the queue has room). Ok if at least one unit was spawned or
 * queued; `ids` are the spawned units, `queued` the number queued.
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
  const cost = unitCost(world, side, type);
  const ids: EntityId[] = [];
  let queued = 0;
  let fail = '';
  for (let i = 0; i < count; i++) {
    if (world.economy[side].gold >= cost) {
      if (!popRoom(world, side, type)) {
        fail = side === 'ATT' ? 'pop_limit' : 'guard_limit';
        break;
      }
      spend(world, side, cost);
      ids.push(spawnOne(world, side, type, buildingId));
      continue;
    }
    if (queuedAt(world, side, buildingId).length >= ECONOMY.queueMaxPerBuilding) {
      fail = 'queue_full';
      break;
    }
    world.queue.items.push({ seq: world.queue.nextSeq++, side, buildingId, unitType: type });
    queued++;
  }
  if (ids.length === 0 && queued === 0) return reject(fail || 'gold');
  return { ok: true, ids, queued };
}

/** `cancelQueued{buildingId, unitType?}`: removes the newest matching item (nothing was paid). */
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
    return { ok: true };
  }
  return reject('not_found');
}

/** Pays and spawns queued units in FIFO order per side while gold allows (every tick). */
export function processQueues(world: World): void {
  const q = world.queue;
  if (q.items.length === 0) return;
  // Items of buildings that are gone (or no longer finished production) are dropped.
  // Items whose type got locked again (unlocking building destroyed) are dropped too (v1.1 §4).
  q.items = q.items.filter(
    (it) =>
      (it.buildingId === 0 || spawnBuilding(world, it.side, it.buildingId)) &&
      canBuyUnit(world, it.side, it.unitType),
  );
  for (const side of ['ATT', 'DEF'] as const) {
    for (;;) {
      const idx = q.items.findIndex((it) => it.side === side);
      if (idx < 0) break;
      const it = q.items[idx]!;
      const cost = unitCost(world, side, it.unitType);
      if (world.economy[side].gold < cost || !popRoom(world, side, it.unitType)) break;
      spend(world, side, cost);
      q.items.splice(idx, 1);
      const id = spawnOne(world, side, it.unitType, it.buildingId);
      world.events.push({ t: 'queue_spawn', side, id, unitType: it.unitType });
    }
  }
}
