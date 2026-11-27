import { performance } from 'node:perf_hooks';
import type { MapStructureType } from '@siege/shared';
import { createWorld, type World } from '../world/world';
import type { StructureEntity } from '../world/entities';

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
