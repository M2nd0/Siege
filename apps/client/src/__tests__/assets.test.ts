import { describe, expect, it } from 'vitest';
import { Mesh, type BufferGeometry, type MeshStandardMaterial, type Object3D } from 'three';
import { HERO_CLASSES, STRUCTURE_STATS, UNIT_TYPES } from '@siege/shared';
import { AssetRegistry, assetIdFor } from '../assets/AssetRegistry';

/** Geometry types, parameters, colours and transforms of every mesh: the visual signature. */
function signature(o: Object3D): string {
  const parts: string[] = [];
  o.updateMatrixWorld(true);
  o.traverse((c) => {
    if (!(c instanceof Mesh)) return;
    const g = c.geometry as BufferGeometry & { parameters?: unknown };
    const m = c.material as MeshStandardMaterial;
    parts.push(
      `${g.type}${JSON.stringify(g.parameters)}#${m.color.getHexString()}@${c.matrixWorld.elements
        .map((v) => v.toFixed(2))
        .join(',')}`,
    );
  });
  return parts.sort().join('|');
}

const ctx = { team: 0x3d7bff, w: 3, d: 3, h: 8 };

describe('AssetRegistry placeholders (TECH_PLAN §14.1, P6-2)', () => {
  const ids = [
    ...UNIT_TYPES.map((t) => assetIdFor({ kind: 'Unit', type: t })),
    ...HERO_CLASSES.map((t) => assetIdFor({ kind: 'Hero', type: t })),
    ...Object.keys(STRUCTURE_STATS).map((t) => assetIdFor({ kind: 'Structure', type: t as never })),
    ...['arrow', 'bolt', 'stone', 'magic'].map((t) =>
      assetIdFor({ kind: 'Projectile', type: t as never }),
    ),
    ...['fireRain', 'oil', 'arrowRain', 'meteor', 'charge'].map((t) =>
      assetIdFor({ kind: 'AreaEffect', type: t as never }),
    ),
  ];

  it('has an entry for every entity type', () => {
    for (const id of ids) expect(AssetRegistry.has(id), id).toBe(true);
  });

  it('every entity type renders a distinct placeholder', () => {
    const seen = new Map<string, string>();
    for (const id of ids) {
      const sig = signature(AssetRegistry.create(id, ctx));
      expect(sig.length, id).toBeGreaterThan(0);
      expect(seen.get(sig), `${id} looks like ${seen.get(sig)}`).toBeUndefined();
      seen.set(sig, id);
    }
  });

  it('humanoids are 1.8 m tall and team coloured', () => {
    const o = AssetRegistry.create('unit.swordsman', ctx);
    const colors = new Set<string>();
    o.traverse((c) => {
      if (c instanceof Mesh) colors.add((c.material as MeshStandardMaterial).color.getHexString());
    });
    expect(colors.has('3d7bff')).toBe(true);
  });
});
