/**
 * Local map drafts (MAP_EDITOR_PLAN D10). Stored in localStorage as one JSON object keyed by
 * draft id. Each value is a version-2 map document.
 */
import {
  BLACKFOREST,
  MAP_DOC_FORMAT,
  MAP_DOC_VERSION,
  migrateMapDocument,
  type MapDocument,
} from '@siege/shared';

const KEY = 'siege.maps.drafts.v1';

function readAll(): Record<string, unknown> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Drafts sorted by title; entries that no longer parse are skipped. */
export function listDrafts(): MapDocument[] {
  const out: MapDocument[] = [];
  for (const v of Object.values(readAll())) {
    try {
      out.push(migrateMapDocument(v));
    } catch {
      // skip unreadable entries
    }
  }
  return out.sort((a, b) => a.meta.title.localeCompare(b.meta.title));
}

export function loadDraft(id: string): MapDocument | null {
  const v = readAll()[id];
  if (v === undefined) return null;
  try {
    return migrateMapDocument(v);
  } catch {
    return null;
  }
}

/** Saves a draft. Returns false when the browser refuses the write (storage full). */
export function saveDraft(doc: MapDocument): boolean {
  const all = readAll();
  all[doc.meta.id] = doc;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function deleteDraft(id: string): void {
  const all = readAll();
  delete all[id];
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function newDraftId(): string {
  return `draft-${crypto.randomUUID()}`;
}

/** A new document: the official layout as a starting point (fork), with a fresh id. */
export function forkOfficial(id: string, title: string): MapDocument {
  return {
    format: MAP_DOC_FORMAT,
    formatVersion: MAP_DOC_VERSION,
    meta: { id, title, description: '' },
    def: JSON.parse(JSON.stringify(BLACKFOREST)) as MapDocument['def'],
  };
}

/** Copies a workshop map into a new local draft (fork) and returns the draft id. */
export function forkWorkshopMap(doc: MapDocument): string {
  const id = newDraftId();
  const copy: MapDocument = { ...doc, meta: { ...doc.meta, id } };
  if (!saveDraft(copy)) throw new Error('browser storage is full');
  return id;
}
