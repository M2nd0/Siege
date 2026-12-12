import { BLACKFOREST } from './blackforest';
import { buildMapDocument, MAP_DOC_FORMAT, MAP_DOC_VERSION, type MapDocument } from './document';
import type { BuiltMap, MapDef } from './types';

export * from './types';
export * from './build';
export * from './placement';
export * from './document';
export * from './rle';
export * from './validate';
export * from './edit';
export * from './workshop';
export { BLACKFOREST } from './blackforest';

/** Official map definitions (the parametric layout, TECH_PLAN §5.2). */
export const MAPS: Record<string, MapDef> = { [BLACKFOREST.id]: BLACKFOREST };

/** Official maps are version-2 documents with no paint layer. */
const documents = new Map<string, MapDocument>();
documents.set(BLACKFOREST.id, {
  format: MAP_DOC_FORMAT,
  formatVersion: MAP_DOC_VERSION,
  meta: { id: BLACKFOREST.id, title: 'Black Forest Castle', description: '' },
  def: BLACKFOREST,
});

const cache = new Map<string, BuiltMap>();

/**
 * Makes a map known to this JS context under `doc.meta.id`, so `getBuiltMap` finds it. Used for
 * drafts that are played in the browser (the editor playtest) and for workshop maps.
 */
export function registerMapDocument(doc: MapDocument): void {
  documents.set(doc.meta.id, doc);
  cache.delete(doc.meta.id);
}

/** True if a map id is known in this JS context (official, or registered with `registerMapDocument`). */
export function isRegisteredMap(mapId: string): boolean {
  return documents.has(mapId);
}

/** Builds (once) and returns the map. The result is shared and must be treated as read-only. */
export function getBuiltMap(mapId: string): BuiltMap {
  let m = cache.get(mapId);
  if (!m) {
    const doc = documents.get(mapId);
    if (!doc) throw new Error(`unknown map: ${mapId}`);
    m = buildMapDocument(doc);
    cache.set(mapId, m);
  }
  return m;
}
