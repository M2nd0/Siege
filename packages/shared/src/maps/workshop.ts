/**
 * Workshop shapes shared by the Worker and the client (docs/MAP_EDITOR_PLAN.md D6, D7).
 */
import { MAP_LIMITS } from '../balance/maps';
import type { MapDocument } from './document';

/** Which map a match plays. Official maps are named; workshop maps are Supabase row ids. */
export type MapRef = { kind: 'official'; id: string } | { kind: 'workshop'; id: string };

export const OFFICIAL_MAP_ID = 'blackforest';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isWorkshopId(id: string): boolean {
  return UUID_RE.test(id);
}

/** Parses an untrusted map reference; null if it is not a known shape. */
export function parseMapRef(raw: unknown): MapRef | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as { kind?: unknown; id?: unknown };
  if (typeof r.id !== 'string') return null;
  if (r.kind === 'official' && r.id === OFFICIAL_MAP_ID) return { kind: 'official', id: r.id };
  if (r.kind === 'workshop' && isWorkshopId(r.id)) return { kind: 'workshop', id: r.id };
  return null;
}

export const MAP_SORTS = ['new', 'popular', 'top'] as const;
export type MapSort = (typeof MAP_SORTS)[number];

/** One entry of the workshop list. */
export interface MapSummary {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  plays: number;
  likes: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** One workshop map with its document (detail, play, fork). */
export interface MapRecord extends MapSummary {
  document: MapDocument;
}

export interface MapListResponse {
  maps: MapSummary[];
}

export interface PublishMapRequest {
  document: unknown;
}

export interface PublishMapResponse {
  id: string;
  version: number;
}

export interface LikeMapResponse {
  liked: boolean;
  likes: number;
}

/** Maximum search text length in a list request. */
export const MAP_SEARCH_MAX = MAP_LIMITS.maxTitleLength;
