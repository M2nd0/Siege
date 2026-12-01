import { describe, expect, it } from 'vitest';
import { HERO_CLASSES, STRUCTURE_STATS, UNIT_TYPES } from '../../packages/shared/src/index';
import { BONES } from './generate/lib/humanoid';
import { ALL_MODELS } from './generate/models';
import { triCount } from './generate/lib/parts';
import { triBudget } from './budgets';
import { Mesh } from 'three';

/** Logical asset IDs of the AssetRegistry that need a 3D model (area effects are VFX only). */
const REQUIRED = [
  ...UNIT_TYPES.map((t) => `unit.${t}`),
  ...HERO_CLASSES.map((t) => `hero.${t}`),
  ...Object.keys(STRUCTURE_STATS).map((t) => `struct.${t}`),
  ...['arrow', 'bolt', 'stone', 'magic'].map((t) => `proj.${t}`),
];

describe('generated models (TECH_PLAN §14.3, P12-2b)', () => {
  const ids = new Set(ALL_MODELS.map((m) => m.id));

  it('has a model for every AssetRegistry ID that needs one', () => {
    for (const id of REQUIRED) expect(ids.has(id), id).toBe(true);
  });

  it('has unique ids', () => {
    expect(ids.size).toBe(ALL_MODELS.length);
  });

  it('humanoids use the humanoid_v1 skeleton and the 11 shared clips', () => {
    const humanoids = ALL_MODELS.filter(
      (m) => /^(hero\.|unit\.)/.test(m.id) && !/ram|catapult|siegeTower/.test(m.id),
    );
    expect(humanoids.length).toBe(HERO_CLASSES.length + UNIT_TYPES.length - 3);
    for (const m of humanoids) {
      const b = m.build();
      const names = (b.clips ?? []).map((c) => c.name).sort();
      expect(names, m.id).toEqual(
        [
          'attack_melee',
          'attack_ranged',
          'block',
          'carry',
          'cast',
          'climb',
          'death_fallback',
          'hit',
          'idle',
          'run',
          'walk',
        ].sort(),
      );
      const bones: string[] = [];
      b.root.traverse((o) => {
        if (o.type === 'Bone') bones.push(o.name);
      });
      expect(bones.sort(), m.id).toEqual([...BONES].sort());
    }
  });

  it('looping clips end on their first pose', () => {
    const b = ALL_MODELS.find((m) => m.id === 'unit.swordsman')!.build();
    for (const name of ['idle', 'walk', 'run', 'climb', 'carry']) {
      const c = b.clips!.find((x) => x.name === name)!;
      for (const t of c.tracks) {
        const n = t.getValueSize();
        const v = t.values;
        for (let i = 0; i < n; i++) expect(v[v.length - n + i]!).toBeCloseTo(v[i]!, 5);
      }
    }
  });

  it('every model is within its triangle budget (largest damage stage / door state)', () => {
    for (const m of ALL_MODELS) {
      const root = m.build().root;
      const byNode = new Map<string, number>();
      let total = 0;
      root.traverse((o) => {
        if (o instanceof Mesh) {
          const t = triCount(o.geometry);
          total += t;
          const owner =
            o.parent && /^(stage_|door_|portcullis_)/.test(o.parent.name) ? o.parent.name : null;
          if (owner) byNode.set(owner, (byNode.get(owner) ?? 0) + t);
        }
      });
      for (const prefix of ['stage_', 'door_', 'portcullis_']) {
        const alts = [...byNode].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
        if (alts.length > 1) total -= alts.reduce((a, b) => a + b, 0) - Math.max(...alts);
      }
      expect(total, `${m.id} ${total}`).toBeLessThanOrEqual(triBudget(m.id));
    }
  });

  it('walls have three damage stages and rubble', () => {
    for (const id of [
      'struct.map_wall',
      'struct.map_wall_weak',
      'struct.map_inner_wall',
      'struct.stoneWall',
      'struct.woodWall',
    ]) {
      const root = ALL_MODELS.find((m) => m.id === id)!.build().root;
      for (const n of ['stage_0', 'stage_1', 'stage_2', 'rubble'])
        expect(root.getObjectByName(n), `${id} ${n}`).toBeTruthy();
    }
  });
});
