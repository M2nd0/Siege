import { describe, expect, it } from 'vitest';
import {
  BLACKFOREST,
  bakePaint,
  encodeMapPaint,
  getBuiltMap,
  paintTerrain,
  type MapDocument,
} from '@siege/shared';
import { createMatch } from '../index';

const doc = (): MapDocument => ({
  format: 'siege-map',
  formatVersion: 2,
  meta: { id: 'test-draft', title: 'Test draft', description: '' },
  def: BLACKFOREST,
  paint: encodeMapPaint(bakePaint(BLACKFOREST)),
});

describe('map documents in the sim (MAP_EDITOR_PLAN M1)', () => {
  it('plays a match on a map document and keeps the registry map separate', () => {
    const painted = paintTerrain(doc(), [200 * 256 + 200, 200 * 256 + 201], 'moat');
    const match = createMatch({
      seed: 7,
      firstAttacker: 0,
      mapId: painted.meta.id,
      mapDoc: painted,
    });
    match.start();
    for (let i = 0; i < 40; i++) match.step();
    expect(match.phase).toBeDefined();
    // The official map is untouched by a document played elsewhere.
    expect(getBuiltMap('blackforest').cellFlags[200 * 256 + 200]! & 1).toBe(0);
  });

  it('gives the same result for the same document and seed', () => {
    const run = () => {
      const m = createMatch({ seed: 11, firstAttacker: 1, mapId: 'test-draft', mapDoc: doc() });
      m.start();
      for (let i = 0; i < 60; i++) m.step();
      return m.phase;
    };
    expect(run()).toBe(run());
  });
});
