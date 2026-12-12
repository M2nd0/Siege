import { describe, expect, it } from 'vitest';
import { BLACKFOREST } from './blackforest';
import { buildMap } from './build';
import {
  bakePaint,
  buildMapDocument,
  encodeMapPaint,
  decodeMapPaint,
  type MapDocument,
} from './document';
import { base64ToBytes, bytesToBase64, decodeRuns, encodeRuns } from './rle';
import { cellsInBrush, paintTerrain, sculptHeights } from './edit';
import { validateMapDocument } from './validate';

const official = (): MapDocument => ({
  format: 'siege-map',
  formatVersion: 2,
  meta: { id: 'blackforest', title: 'Black Forest Castle', description: '' },
  def: BLACKFOREST,
});

describe('rle', () => {
  it('round-trips runs and base64', () => {
    const values = [0, 0, 0, -5, -5, 7, 300, 300, 300, 300];
    const s = encodeRuns(values);
    expect(Array.from(decodeRuns(s, values.length))).toEqual(values);
    const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it('rejects data that does not fit the length or is not base64', () => {
    const s = encodeRuns([1, 1, 2]);
    expect(() => decodeRuns(s, 4)).toThrow();
    expect(() => decodeRuns('not base64!', 3)).toThrow();
    expect(() => encodeRuns([1.5])).toThrow();
  });
});

describe('map documents', () => {
  it('builds the official map the same as the parametric builder', () => {
    const a = buildMapDocument(official());
    const b = buildMap(BLACKFOREST);
    expect(Array.from(a.cellFlags)).toEqual(Array.from(b.cellFlags));
    expect(a.heights).toEqual(b.heights);
  });

  it('bakes, encodes and decodes a paint layer close to the parametric terrain', () => {
    const base = buildMap(BLACKFOREST);
    const paint = decodeMapPaint(encodeMapPaint(bakePaint(BLACKFOREST)), BLACKFOREST.size);
    expect(Array.from(paint.cellFlags)).toEqual(Array.from(base.cellFlags));
    for (let i = 0; i < base.heights.length; i++) {
      expect(Math.abs(paint.heights[i]! - base.heights[i]!)).toBeLessThanOrEqual(0.005);
    }
  });

  it('applies a moat paint on ground cells', () => {
    const doc = paintTerrain(official(), [10 * 256 + 10], 'moat');
    const built = buildMapDocument(doc);
    expect(built.cellFlags[10 * 256 + 10]! & 1).toBe(1);
  });

  it('raises the heightfield under the brush', () => {
    const before = buildMapDocument(official()).heights;
    const doc = sculptHeights(official(), 60, 60, 1);
    const after = buildMapDocument(doc).heights;
    const V = 257;
    expect(after[60 * V + 60]! - before[60 * V + 60]!).toBeCloseTo(0.5, 2);
    expect(cellsInBrush(256, 60, 60, 2).length).toBeGreaterThan(0);
  });

  it('validates the official map without errors', () => {
    const v = validateMapDocument(official());
    expect(v.errors).toEqual([]);
  });

  it('rejects a bad title and a wrong format', () => {
    const bad = { ...official(), meta: { ...official().meta, title: 'x' } };
    expect(validateMapDocument(bad).errors.join(' ')).toMatch(/title/);
    expect(validateMapDocument({ format: 'other' }).errors.length).toBe(1);
  });

  it('rejects a map where the moat cuts the deploy zone off from the core', () => {
    const wall = Array.from({ length: 256 * 6 }, (_, i) => {
      const x = 140 + (i % 6);
      const z = Math.floor(i / 6);
      return z * 256 + x;
    });
    const doc = paintTerrain(official(), wall, 'moat');
    const v = validateMapDocument(doc);
    expect(v.errors.join(' ')).toMatch(/cannot be reached/);
  });
});
