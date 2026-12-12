import { performance } from 'node:perf_hooks';
import { expect } from 'vitest';
import { BUILDINGS, type BuildingType, type EntityId } from '@siege/shared';
import { checkPlacement, placeStructure } from '../structures/build';
import { sampleHeight, type HeroClass, type MapStructureType, type Side } from '@siege/shared';
import { createWorld, drainEvents, playerOf, type World } from '../world/world';
import { spawnHero } from '../hero/state';
import type { HeroEntity, StructureEntity } from '../world/entities';
import type { SimEvent } from '../world/events';
import { stepWorld } from '../world/step';
import type { Match } from '../match/match';
import type { Phase } from '@siege/shared';
import { processQueues } from '../economy/queue';

/** Runs the production queues until they are empty (1 s per unit); returns the spawned ids. */
export function finishQueues(w: World, maxTicks = 3000): EntityId[] {
  const ids: EntityId[] = [];
  for (let i = 0; i < maxTicks && w.queue.items.length > 0; i++) {
    w.tick++;
    const n = w.events.length;
    processQueues(w);
    for (const e of w.events.slice(n)) if (e.t === 'queue_spawn') ids.push(e.id);
  }
  return ids;
}

/** Test world; tech locks (v1.1 §4) are off unless asked for (legacy tests predate them). */
export function newWorld(seed = 1, techLocks = false, drowning = false): World {
  return createWorld({ seed, clock: () => performance.now(), techLocks, drowning });
}

export function mapStructure(world: World, key: string): StructureEntity {
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.mapKey === key) return e;
  }
  throw new Error(`no map structure ${key}`);
}

export function structuresOfType(world: World, type: MapStructureType): StructureEntity[] {
  const out: StructureEntity[] = [];
  for (const e of world.entities.values())
    if (e.kind === 'Structure' && e.type === type) out.push(e);
  return out;
}

/** Follows FF next pointers from a node; returns the visited nodes (stops at a seed). */
export function tracePath(world: World, start: number, max = 2000): number[] {
  const ff = world.ffAttCore;
  const out = [start];
  let n = start;
  for (let i = 0; i < max; i++) {
    const nx = ff.next[n]!;
    if (nx < 0) break;
    out.push(nx);
    n = nx;
  }
  return out;
}

/** Steps `ticks` ticks and returns every event emitted. */
export function run(world: World, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    stepWorld(world);
    out.push(...drainEvents(world));
  }
  return out;
}

/** Steps until `pred` holds (checked after each tick) or `maxTicks`; returns ticks used or -1. */
export function runUntil(world: World, pred: () => boolean, maxTicks: number): number {
  for (let i = 1; i <= maxTicks; i++) {
    stepWorld(world);
    drainEvents(world);
    if (pred()) return i;
  }
  return -1;
}

/** Spawns the hero of `side`'s player at (x, z) (heroes, detection tests). */
export function heroStub(
  world: World,
  heroClass: HeroClass,
  side: Side,
  x: number,
  z: number,
): HeroEntity {
  const h = spawnHero(world, playerOf(world, side), heroClass);
  placeHero(world, h, x, z);
  return h;
}

/** Teleports a hero (and its controller body) onto the surface at (x, z). */
export function placeHero(
  world: World,
  h: HeroEntity,
  x: number,
  z: number,
  layer: 0 | 1 = 0,
): void {
  const y = layer === 1 ? world.nav.wallWalkHeight : sampleHeight(world.map, x, z);
  h.pos = { x, y, z };
  Object.assign(h.body, { x, y, z, layer, vy: 0, grounded: true, climb: null });
  h.layer = layer;
  h.ai.anchor = { x, z, layer };
  h.ai.path = null;
}

/** Forces a match into a phase with plenty of time left (command-layer tests). */
export function setPhase(m: Match, phase: Phase): void {
  m.phase = phase;
  m.world.phase = phase;
  m.phaseTicksLeft = 2000;
  if (phase === 'BATTLE' || phase === 'OVERTIME') {
    for (const p of [0, 1] as const) m.heroPick[p] ??= 'knight';
    m.spawnHeroes();
  }
}

/** Places a building at the valid anchor nearest to (nx, nz). */
export function placeNear(
  w: World,
  type: BuildingType,
  side: Side,
  nx: number,
  nz: number,
): StructureEntity {
  const d = BUILDINGS[type];
  const N = w.map.size;
  let best: { x: number; z: number } | null = null;
  let bestD = Infinity;
  for (let z = 0; z + d.footprint[1] <= N; z++) {
    for (let x = 0; x + d.footprint[0] <= N; x++) {
      const dd = Math.hypot(x - nx, z - nz);
      if (dd >= bestD) continue;
      if (!(w.map.zones[z * N + x]! & d.zones)) continue;
      if (!checkPlacement(w, type, x, z, 0).ok) continue;
      best = { x, z };
      bestD = dd;
    }
  }
  if (!best) throw new Error(`no anchor for ${type}`);
  const r = placeStructure(w, type, best.x, best.z, 0, side);
  expect(r).toMatchObject({ ok: true });
  return w.entities.get((r as { id: EntityId }).id) as StructureEntity;
}
