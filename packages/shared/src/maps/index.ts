import { BLACKFOREST } from './blackforest';
import { buildMap } from './build';
import type { BuiltMap, MapDef } from './types';

export * from './types';
export * from './build';
export * from './placement';
export { BLACKFOREST } from './blackforest';

export const MAPS: Record<string, MapDef> = { [BLACKFOREST.id]: BLACKFOREST };

const cache = new Map<string, BuiltMap>();

/** Builds (once) and returns the map. The result is shared and must be treated as read-only. */
export function getBuiltMap(mapId: string): BuiltMap {
  let m = cache.get(mapId);
  if (!m) {
    const def = MAPS[mapId];
    if (!def) throw new Error(`unknown map: ${mapId}`);
    m = buildMap(def);
    cache.set(mapId, m);
  }
  return m;
}
