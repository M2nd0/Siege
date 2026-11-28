import { performance } from 'node:perf_hooks';
import type { HeroClass, MapStructureType, Side } from '@siege/shared';
import { createWorld, drainEvents, type World } from '../world/world';
import type { HeroEntity, StructureEntity } from '../world/entities';
import type { SimEvent } from '../world/events';
import { stepWorld } from '../world/step';
import type { Match } from '../match/match';
import type { Phase } from '@siege/shared';

export function newWorld(seed = 1): World {
  return createWorld({ seed, clock: () => performance.now() });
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

/** A DEF hero placeholder for detection tests (heroes arrive in P4). */
export function heroStub(
  world: World,
  heroClass: HeroClass,
  side: Side,
  x: number,
  z: number,
): HeroEntity {
  const h: HeroEntity = {
    id: world.ids.next(),
    kind: 'Hero',
    heroClass,
    side,
    pos: { x, y: 0, z },
    rot: 0,
    hp: 100,
    maxHp: 100,
    layer: 0,
    flags: 0,
    alive: true,
    statuses: {},
  };
  world.entities.set(h.id, h);
  return h;
}

/** Forces a match into a phase with plenty of time left (command-layer tests). */
export function setPhase(m: Match, phase: Phase): void {
  m.phase = phase;
  m.world.phase = phase;
  m.phaseTicksLeft = 2000;
}
