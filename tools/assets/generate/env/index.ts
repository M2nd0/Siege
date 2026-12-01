/** Trees (3 types), rocks, torches and projectile models (TECH_PLAN §14.3). */
import { DodecahedronGeometry, IcosahedronGeometry, Vector3 } from 'three';
import { ModelBuilder } from '../lib/builder';
import { P } from '../lib/gear';
import { at, ball, box, crystal, cyl, finish, rope, type Geo } from '../lib/parts';
import { mulberry32 } from '../lib/rng';
import type { ModelDef } from '../types';

const def = (
  id: string,
  category: ModelDef['category'],
  note: string,
  build: ModelDef['build'],
): ModelDef => ({ id, category, note, build });

function rock(seed: number, r: number, sx: number, sy: number, sz: number, color: number): Geo {
  const rnd = mulberry32(seed);
  const g = seed % 2 ? new DodecahedronGeometry(r, 0) : new IcosahedronGeometry(r, 0);
  const p = g.getAttribute('position');
  const seen = new Map<string, Vector3>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)}|${p.getY(i).toFixed(3)}|${p.getZ(i).toFixed(3)}`;
    let o = seen.get(k);
    if (!o) {
      o = new Vector3((rnd() - 0.5) * r * 0.3, (rnd() - 0.5) * r * 0.3, (rnd() - 0.5) * r * 0.3);
      seen.set(k, o);
    }
    p.setXYZ(i, (p.getX(i) + o.x) * sx, (p.getY(i) + o.y) * sy + r * sy, (p.getZ(i) + o.z) * sz);
  }
  g.computeVertexNormals();
  return finish(g, color, 0.25);
}

export const ENV_MODELS: ModelDef[] = [
  def('env.tree_pine', 'env', 'Pine: tapered trunk and 4 stacked cones', () => {
    const b = new ModelBuilder('tree_pine');
    b.add('body', [
      at(cyl(0.18, 0.3, 2.2, 0x5a3d26, 6), 0, 0, 0),
      ...[0, 1, 2, 3].map((i) =>
        at(
          cyl(0, 1.7 - i * 0.33, 1.9 - i * 0.2, i % 2 ? 0x2d5a34 : 0x336b3c, 8),
          0,
          1.5 + i * 1.15,
          0,
        ),
      ),
    ]);
    return { root: b.build() };
  }),
  def('env.tree_oak', 'env', 'Oak: thick trunk with forked limbs and a lumpy canopy', () => {
    const b = new ModelBuilder('tree_oak');
    b.add('body', [
      at(cyl(0.3, 0.5, 2.6, 0x5a4026, 7), 0, 0, 0),
      at(cyl(0.12, 0.2, 1.6, 0x5a4026, 6), 0.5, 2.0, 0, 0, 0, -0.7),
      at(cyl(0.12, 0.2, 1.6, 0x5a4026, 6), -0.5, 2.0, 0.1, 0, 0, 0.7),
    ]);
    const c = [
      [0, 4.2, 0, 1.9],
      [1.2, 3.6, 0.3, 1.3],
      [-1.3, 3.7, -0.2, 1.4],
      [0.2, 3.5, 1.2, 1.2],
      [-0.2, 5.1, -0.4, 1.2],
    ] as const;
    b.add(
      'body',
      c.map(([x, y, z, r], i) =>
        at(ball(r, i % 2 ? 0x4c7a38 : 0x3f6b30, 7), x, y, z, 0, 0, 0, 1, 0.85, 1),
      ),
    );
    return { root: b.build() };
  }),
  def(
    'env.tree_birch',
    'env',
    'Birch: white trunk with dark bands and a light, narrow canopy',
    () => {
      const b = new ModelBuilder('tree_birch');
      b.add('body', [
        at(cyl(0.14, 0.22, 4.4, 0xe3dfd0, 6), 0, 0, 0),
        ...[0.8, 1.7, 2.6, 3.4].map((y) => at(cyl(0.15, 0.16, 0.08, 0x2a2a28, 6), 0, y, 0)),
      ]);
      b.add(
        'body',
        [
          [0, 5.0, 0, 1.0],
          [0.5, 4.2, 0.2, 0.8],
          [-0.5, 4.5, -0.2, 0.85],
          [0, 5.9, 0, 0.6],
        ].map(([x, y, z, r]) => at(ball(r!, 0x7aa14a, 7), x!, y!, z!, 0, 0, 0, 1, 1.2, 1)),
      );
      return { root: b.build() };
    },
  ),
  ...[1, 2, 3].map((n) =>
    def(
      `env.rock_${'abc'[n - 1]}`,
      'env',
      `Rock variant ${n}: faceted boulder${n === 3 ? ' cluster' : ''}`,
      () => {
        const b = new ModelBuilder(`rock_${n}`);
        if (n === 1) b.add('body', rock(3, 1, 1.2, 0.8, 1, 0x7d7a74));
        if (n === 2)
          b.add('body', [
            rock(5, 0.8, 1, 1.4, 0.9, 0x6f6c68),
            at(rock(8, 0.5, 1, 0.7, 1, 0x7d7a74), 1.0, 0, 0.4),
          ]);
        if (n === 3)
          b.add('body', [
            rock(11, 0.9, 1.3, 0.6, 1.1, 0x86827a),
            at(rock(13, 0.5, 1, 0.9, 1, 0x6f6c68), -1.0, 0, 0.3),
            at(rock(17, 0.35, 1, 1, 1, 0x7d7a74), 0.7, 0, -0.9),
          ]);
        return { root: b.build() };
      },
    ),
  ),
  def('env.torch', 'env', 'Standing torch 2 m: wooden pole, iron cup, glowing flame', () => {
    const b = new ModelBuilder('torch');
    b.add('body', at(cyl(0.05, 0.07, 1.8, P.darkWood, 6), 0, 0, 0));
    b.add('metal', [
      at(cyl(0.14, 0.07, 0.22, P.iron, 7), 0, 1.7, 0),
      at(box(0.3, 0.05, 0.05, P.iron), 0, 1.45, 0),
    ]);
    b.add('glow_fire', [
      at(crystal(0.14, 0.5, 0xffffff), 0, 1.85, 0),
      at(crystal(0.08, 0.3, 0xffffff), 0.05, 1.9, 0.03),
    ]);
    return { root: b.build() };
  }),
  def('proj.arrow', 'proj', 'Arrow 0.9 m: shaft, steel head, fletching (points along +Z)', () => {
    const b = new ModelBuilder('arrow');
    b.add(
      'body',
      at(cyl(0.012, 0.012, 0.8, P.wood, 4), 0, 0, 0, Math.PI / 2).translate(0, 0, -0.4),
    );
    b.add('metal', at(cyl(0, 0.03, 0.12, P.steel, 4), 0, 0, 0.4, Math.PI / 2));
    b.add(
      'cloth',
      [0, Math.PI / 2].map((a) => at(box(0.12, 0.003, 0.14, 0xe8e4da, 0), 0, 0, -0.38, 0, 0, a)),
    );
    return { root: b.build() };
  }),
  def(
    'proj.bolt',
    'proj',
    'Ballista bolt 1.5 m: thick shaft, iron head, vanes (points along +Z)',
    () => {
      const b = new ModelBuilder('bolt');
      b.add(
        'body',
        at(cyl(0.03, 0.03, 1.3, P.darkWood, 5), 0, 0, 0, Math.PI / 2).translate(0, 0, -0.65),
      );
      b.add('metal', at(cyl(0, 0.08, 0.3, P.iron, 5), 0, 0, 0.8, Math.PI / 2));
      b.add(
        'body',
        [0, Math.PI / 2].map((a) => at(box(0.2, 0.01, 0.22, P.leather, 0), 0, 0, -0.62, 0, 0, a)),
      );
      return { root: b.build() };
    },
  ),
  def('proj.stone', 'proj', 'Catapult boulder 0.9 m: rough grey stone', () => {
    const b = new ModelBuilder('stone');
    b.add('body', at(rock(21, 0.45, 1, 1, 1, 0x6b665e), 0, -0.45, 0));
    return { root: b.build() };
  }),
  def(
    'proj.magic',
    'proj',
    'Magic bolt 0.6 m: glowing orb with a trailing shard tail (points along +Z)',
    () => {
      const b = new ModelBuilder('magic');
      b.add('glow_magic', [
        at(ball(0.2, 0xffffff, 8), 0, 0, 0),
        at(crystal(0.1, 0.7, 0xffffff), 0, 0, -0.5, -Math.PI / 2),
      ]);
      return { root: b.build() };
    },
  ),
];
void rope;
