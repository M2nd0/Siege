import { WORKERS, type EntityId } from '@siege/shared';
import { spend } from '../economy/economy';
import { secondsToTicks } from '../time';
import { cancelRepair, repairCap, startRepair } from '../structures/repair';
import { distToRect } from '../structures/structures';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { openSpotNear } from './guards';
import { orderHold, orderMove } from './orders';
import { spawnUnit } from './spawn';

/**
 * Defender workers (DECISIONS 2026-12-12). A masons' hut (`masonHut`) keeps `WORKERS.perHut`
 * workers alive. A worker walks to the most damaged defender structure that no other worker is
 * repairing, stands within `WORKERS.reachDist` of it and repairs it through the normal repair
 * rules (gold per HP, repair cap, pause after a hit). Workers never fight. The hut's death kills
 * its workers (`releaseWallArchers` runs on every destroyed or sold structure).
 */

const HUT = 'masonHut';
const EPS = 1e-9;

/** A structure a worker may repair now: finished, defender-owned, damaged and under its cap. */
function needsWork(world: World, s: StructureEntity | undefined): s is StructureEntity {
  return (
    !!s &&
    s.kind === 'Structure' &&
    s.alive &&
    s.side === 'DEF' &&
    s.destructible &&
    !s.rubble &&
    !s.construction &&
    s.type !== 'barricade' &&
    s.hp < repairCap(world, s) - EPS
  );
}

function workersOf(world: World, hutId: EntityId): number {
  let n = 0;
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.worker && e.anchorId === hutId) n++;
  }
  return n;
}

/** Keeps each finished masons' hut at `perHut` workers; a new one costs gold and a training time. */
function trainWorkers(world: World): void {
  for (const hut of world.entities.values()) {
    if (
      hut.kind !== 'Structure' ||
      !hut.alive ||
      hut.side !== 'DEF' ||
      hut.type !== HUT ||
      hut.rubble ||
      hut.construction
    )
      continue;
    if (workersOf(world, hut.id) >= WORKERS.perHut) {
      hut.train = null;
      continue;
    }
    if (!hut.train) {
      hut.train = { readyTick: world.tick + secondsToTicks(WORKERS.trainSeconds) };
      continue;
    }
    if (world.tick < hut.train.readyTick) continue;
    if (!spend(world, 'DEF', WORKERS.cost)) continue; // wait for gold
    const p = openSpotNear(world, hut.pos.x, hut.pos.z, 'DEF');
    const u = spawnUnit(world, 'worker', 'DEF', p.x, p.z, 0);
    u.anchorId = hut.id;
    hut.train = null;
  }
}

/** The damaged structure with the lowest HP fraction that no worker has claimed (first wins ties). */
function pickTarget(world: World, claimed: ReadonlyMap<number, number>): StructureEntity | null {
  let best: StructureEntity | null = null;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || claimed.has(e.id) || !needsWork(world, e)) continue;
    if (!best || e.hp / e.maxHp < best.hp / best.maxHp - EPS) best = e;
  }
  return best;
}

/** Gives up the current job: stops its repair and frees the claim. */
function releaseJob(world: World, u: UnitEntity, claimed: Map<number, number>): void {
  const w = u.worker!;
  if (w.targetId) {
    cancelRepair(world, w.targetId as EntityId);
    if (claimed.get(w.targetId) === u.id) claimed.delete(w.targetId);
  }
  w.targetId = 0;
  w.working = false;
  w.nextRepathTick = 0;
}

function stepWorker(world: World, u: UnitEntity, claimed: Map<number, number>): void {
  const w = u.worker!;
  let target: StructureEntity | undefined = w.targetId
    ? (world.entities.get(w.targetId as EntityId) as StructureEntity | undefined)
    : undefined;
  if (w.targetId && !needsWork(world, target)) {
    releaseJob(world, u, claimed);
    target = undefined;
  }
  if (!target) {
    if (world.economy.DEF.gold <= 0) return; // nothing to pay with: stay idle
    const t = pickTarget(world, claimed);
    if (!t) return;
    w.targetId = t.id;
    w.working = false;
    w.nextRepathTick = 0;
    claimed.set(t.id, u.id);
    target = t;
  }

  if (distToRect(u.pos.x, u.pos.z, target.rect) <= WORKERS.reachDist) {
    // startRepair also refuses when gold is out or the phase has no repairs.
    w.working = startRepair(world, target.id).ok;
    if (w.working) {
      if (target.repair) target.repair.worker = u.id;
      if (u.move.mode !== 'hold') orderHold(u);
    }
    return;
  }

  if (w.working) {
    cancelRepair(world, target.id);
    w.working = false;
  }
  if (world.tick >= w.nextRepathTick) {
    const p = openSpotNear(world, target.pos.x, target.pos.z, 'DEF');
    orderMove(world, u, p.x, p.z, 0);
    w.nextRepathTick = world.tick + secondsToTicks(WORKERS.repathSeconds);
  }
}

/** Runs the masons' huts and the workers (each tick, before repairs run). */
export function updateWorkers(world: World): void {
  trainWorkers(world);
  const claimed = new Map<number, number>();
  const workers: UnitEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind !== 'Unit' || !e.alive || !e.worker) continue;
    workers.push(e);
    if (e.worker.targetId) claimed.set(e.worker.targetId, e.id);
  }
  for (const u of workers) stepWorker(world, u, claimed);
  // A worker's repair with no worker behind it (the worker died) stops here.
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.repair && e.repair.worker !== 0 && !claimed.has(e.id)) {
      e.repair = null;
    }
  }
}
