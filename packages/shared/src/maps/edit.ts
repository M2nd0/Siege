/**
 * Pure edit operations on a map document (MAP_EDITOR_PLAN ME-5, ME-6). Each returns a new
 * document, so the editor keeps an undo history of plain values.
 */
import { MAP_LIMITS } from '../balance/maps';
import { bakePaint, decodeMapPaint, encodeMapPaint, type MapDocument } from './document';
import { CellFlag, TERRAIN_FLAGS, type MapDef, type MapPaint } from './types';

export type TerrainTool = 'moat' | 'forest' | 'bridge' | 'ground';

/** Decoded paint of a document; the first edit bakes the parametric terrain into a paint layer. */
function currentPaint(doc: MapDocument): MapPaint {
  return doc.paint ? decodeMapPaint(doc.paint, doc.def.size) : bakePaint(doc.def);
}

/** Replaces the parametric definition (rings, routes, zones…). Terrain paint is kept. */
export function withDef(doc: MapDocument, def: MapDef): MapDocument {
  return { ...doc, def };
}

/** Sets one terrain kind on the given ground cells (replaces the other terrain bits). */
export function paintTerrain(
  doc: MapDocument,
  cells: readonly number[],
  tool: TerrainTool,
): MapDocument {
  const paint = currentPaint(doc);
  const bit =
    tool === 'moat'
      ? CellFlag.MOAT
      : tool === 'forest'
        ? CellFlag.FOREST
        : tool === 'bridge'
          ? CellFlag.BRIDGE
          : 0;
  const N = doc.def.size;
  for (const c of cells) {
    if (c < 0 || c >= N * N) continue;
    paint.cellFlags[c] = (paint.cellFlags[c]! & ~TERRAIN_FLAGS) | bit;
  }
  return { ...doc, paint: encodeMapPaint(paint) };
}

/** Raises (`sign` 1) or lowers (`sign` -1) every vertex within the brush radius by one step. */
export function sculptHeights(doc: MapDocument, cx: number, cz: number, sign: 1 | -1): MapDocument {
  const paint = currentPaint(doc);
  const N = doc.def.size;
  const V = N + 1;
  const r = MAP_LIMITS.brushRadius;
  const step = sign * MAP_LIMITS.brushHeightStep;
  for (let j = Math.max(0, Math.floor(cz - r)); j <= Math.min(N, Math.ceil(cz + r)); j++) {
    for (let i = Math.max(0, Math.floor(cx - r)); i <= Math.min(N, Math.ceil(cx + r)); i++) {
      if (Math.hypot(i - cx, j - cz) <= r) paint.heights[j * V + i]! += step;
    }
  }
  return { ...doc, paint: encodeMapPaint(paint) };
}

/** Ground cell indices inside the brush disk around a point (metres). */
export function cellsInBrush(size: number, cx: number, cz: number, radius: number): number[] {
  const out: number[] = [];
  for (
    let z = Math.max(0, Math.floor(cz - radius));
    z <= Math.min(size - 1, Math.floor(cz + radius));
    z++
  ) {
    for (
      let x = Math.max(0, Math.floor(cx - radius));
      x <= Math.min(size - 1, Math.floor(cx + radius));
      x++
    ) {
      if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= radius) out.push(z * size + x);
    }
  }
  return out;
}

/** Drops the paint layer, so the terrain follows the parametric definition again. */
export function clearPaint(doc: MapDocument): MapDocument {
  const { paint: _removed, ...rest } = doc;
  return rest;
}
