/**
 * Map documents (MAP_EDITOR_PLAN D1): the JSON form of a map that the editor writes, the sim
 * reads and the workshop stores. Pure data; no DOM, three or Cloudflare APIs.
 */
import { buildMap } from './build';
import { decodeRuns, encodeRuns } from './rle';
import type { BuiltMap, MapDef, MapPaint } from './types';

export const MAP_DOC_FORMAT = 'siege-map';
export const MAP_DOC_VERSION = 2;

export interface MapMeta {
  /** Registry key. Official maps use their name, drafts and workshop maps use their own id. */
  id: string;
  title: string;
  description: string;
}

/** Encoded paint layer as stored in JSON. */
export interface MapPaintDoc {
  /** Int16 heights in centimetres, run-length encoded (base64). */
  heightRle: string;
  /** uint8 cell flags, run-length encoded (base64). */
  cellRle: string;
}

export interface MapDocument {
  format: typeof MAP_DOC_FORMAT;
  formatVersion: typeof MAP_DOC_VERSION;
  meta: MapMeta;
  def: MapDef;
  paint?: MapPaintDoc;
}

/** Parses an unknown value into a map document. Only version 2 exists; no older form is stored. */
export function migrateMapDocument(raw: unknown): MapDocument {
  if (typeof raw !== 'object' || raw === null)
    throw new TypeError('map document must be an object');
  const r = raw as Partial<MapDocument>;
  if (r.format !== MAP_DOC_FORMAT) throw new TypeError(`unknown map format: ${String(r.format)}`);
  if (r.formatVersion !== MAP_DOC_VERSION) {
    throw new TypeError(`unsupported map format version: ${String(r.formatVersion)}`);
  }
  if (!r.meta || typeof r.meta !== 'object') throw new TypeError('map meta missing');
  if (!r.def || typeof r.def !== 'object') throw new TypeError('map def missing');
  return r as MapDocument;
}

export function serializeMapDocument(doc: MapDocument): string {
  return JSON.stringify(doc);
}

/** Size of the canonical JSON form in bytes (UTF-8, ASCII in practice). */
export function mapDocumentBytes(doc: MapDocument): number {
  return serializeMapDocument(doc).length;
}

/** Encodes a decoded paint layer. */
export function encodeMapPaint(paint: MapPaint): MapPaintDoc {
  const heights = new Int16Array(paint.heights.length);
  for (let i = 0; i < heights.length; i++) heights[i] = Math.round(paint.heights[i]! * 100);
  return { heightRle: encodeRuns(heights), cellRle: encodeRuns(paint.cellFlags) };
}

/** Decodes a paint layer for a map of `size` metres. Throws if the data does not fit the map. */
export function decodeMapPaint(enc: MapPaintDoc, size: number): MapPaint {
  const V = size + 1;
  const cm = decodeRuns(enc.heightRle, V * V);
  const heights = new Float32Array(V * V);
  for (let i = 0; i < cm.length; i++) heights[i] = cm[i]! / 100;
  const flags = decodeRuns(enc.cellRle, size * size);
  return { cellFlags: Uint8Array.from(flags), heights };
}

/** The current parametric terrain as a paint layer ("bake"): the first step of a painted edit. */
export function bakePaint(def: MapDef): MapPaint {
  const built = buildMap(def);
  return { cellFlags: Uint8Array.from(built.cellFlags), heights: Float32Array.from(built.heights) };
}

/** Builds the map of a document: decodes its paint, then runs the shared builder. */
export function buildMapDocument(doc: MapDocument): BuiltMap {
  const paint = doc.paint ? decodeMapPaint(doc.paint, doc.def.size) : undefined;
  return buildMap(doc.def, paint);
}
