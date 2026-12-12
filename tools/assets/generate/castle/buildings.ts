/**
 * v1.1 economy and production buildings (CHANGES_v1_1 §3.2, §4): a hall with a roof, a banner
 * in team colours and one accent piece per building type so every model is distinct. Footprints
 * follow the sim (4×4 or 6×6, 1 cell = 1 m).
 */
import { ModelBuilder } from '../lib/builder';
import { at, ball, banner, bevelBox, box, cyl } from '../lib/parts';
import type { ModelDef } from '../types';

/** [size, height, wall colour, roof colour, accent colour, accent shape] */
type Spec = [
  4 | 6,
  number,
  number,
  number,
  number,
  'crates' | 'tower' | 'orb' | 'chimney' | 'bell' | 'targets' | 'logs' | 'coins',
];

export const BUILDING_SPECS: Record<string, Spec> = {
  supplyCamp: [4, 3, 0x9a8460, 0x6b4a2a, 0xc9a24a, 'crates'],
  lumberCamp: [4, 3, 0x7a5a38, 0x3f5a2a, 0x8b6a3e, 'logs'],
  treasury: [4, 4, 0x8d8a83, 0x4a4a62, 0xd4a53a, 'coins'],
  market: [4, 3, 0xa88a5a, 0xa23a32, 0xe0c060, 'crates'],
  warCamp: [6, 4, 0x6e5a44, 0x4b3a2a, 0xa23a32, 'tower'],
  armory: [4, 3.5, 0x77736c, 0x3b3f46, 0xb9c1c9, 'chimney'],
  archeryRange: [4, 3, 0x7d6a4a, 0x5a3f22, 0xe8e4da, 'targets'],
  siegeWorkshop: [6, 4.5, 0x7a5a38, 0x4b3220, 0x6c727a, 'chimney'],
  sappersLodge: [4, 3, 0x5a4a38, 0x3a3026, 0xb85a22, 'chimney'],
  shrine: [4, 4.5, 0xcfc8e0, 0x3b2d6b, 0x8a6fe0, 'orb'],
  guardhouse: [4, 4, 0x8d8a83, 0x5a3a22, 0x4a6fa5, 'tower'],
  barracks: [4, 3, 0x8a7a66, 0x6a3a2a, 0x4a6fa5, 'targets'],
  chapel: [4, 5, 0xdad4c6, 0x4a5a7a, 0xd4a53a, 'bell'],
  forge: [4, 3.5, 0x6a6660, 0x2a2826, 0xe06a1c, 'chimney'],
  mageTower: [4, 7, 0x5e5a78, 0x3b2d6b, 0x66ccff, 'orb'],
  listeningStation: [4, 3, 0x6a7a62, 0x3a4a32, 0x9ad0b0, 'bell'],
  championTent: [4, 4, 0x8a3a32, 0x4b1f1a, 0xd4a53a, 'tower'],
  heroHall: [4, 5, 0x9a948a, 0x2f3f6a, 0xd4a53a, 'tower'],
  masonHut: [4, 3.5, 0xa39b8a, 0x6b4f32, 0xc9a24a, 'chimney'],
};

function building(id: string, s: Spec): ModelDef {
  const [size, h, wall, roof, accent, shape] = s;
  return {
    id: `struct.${id}`,
    category: 'struct',
    note: `Building ${id} ${size}×${size} m: ${shape} accent, team banner and trim`,
    build() {
      const b = new ModelBuilder(id);
      const hw = size / 2 - 0.3;
      b.add('body', [
        at(bevelBox(hw * 2, h, hw * 2, 0.08, wall), 0, 0, 0),
        at(box(hw * 2 + 0.4, 0.3, hw * 2 + 0.4, 0x55524c), 0, 0, 0),
      ]);
      // Pitched roof (two slabs) in the building's roof colour.
      b.add('body', [
        at(box(hw * 2 + 0.5, 0.25, hw + 0.4, roof), 0, h + 0.35, -hw / 2 - 0.1),
        at(box(hw * 2 + 0.5, 0.25, hw + 0.4, roof), 0, h + 0.35, hw / 2 + 0.1),
        at(box(hw * 2 + 0.5, 0.3, 0.3, roof), 0, h + 0.75, 0),
      ]);
      const x = hw * 0.55;
      switch (shape) {
        case 'crates':
          b.add(
            'body',
            [-1, 0, 1].map((i) =>
              at(box(0.8, 0.8 + (i === 0 ? 0.4 : 0), 0.8, accent), i * 1.0, 0.3, hw + 0.6),
            ),
          );
          break;
        case 'logs':
          b.add(
            'body',
            [0, 1, 2].map((i) =>
              at(
                cyl(0.3, 0.3, hw * 1.6, accent, 8),
                -hw + i * 0.7,
                0.3 + (i === 1 ? 0.5 : 0),
                hw + 0.6,
              ),
            ),
          );
          break;
        case 'coins':
          b.add(
            'body',
            [0, 1, 2].map((i) =>
              at(cyl(0.7 - i * 0.12, 0.7 - i * 0.12, 0.25, accent, 10), x, h + 1.0 + i * 0.25, 0),
            ),
          );
          break;
        case 'tower':
          b.add('body', [
            at(box(1.4, h + 2.2, 1.4, wall), x, 0, -x),
            at(box(1.8, 0.5, 1.8, accent), x, h + 2.2, -x),
          ]);
          break;
        case 'orb':
          b.add('body', [at(cyl(0.2, 0.3, 1.0, accent, 6), 0, h + 0.9, 0)]);
          b.add('glow_magic', at(ball(0.65, accent), 0, h + 2.0, 0));
          break;
        case 'chimney':
          b.add('body', [
            at(box(0.9, 2.4, 0.9, accent), x, h * 0.6, -x),
            at(box(1.1, 0.3, 1.1, 0x2a2826), x, h * 0.6 + 2.4, -x),
          ]);
          break;
        case 'bell':
          b.add('body', [
            at(box(0.3, 1.6, 0.3, accent), 0, h + 0.8, 0),
            at(box(1.0, 0.2, 0.3, accent), 0, h + 2.4, 0),
            at(cyl(0.2, 0.45, 0.6, 0xd4a53a, 8), 0, h + 1.9, 0),
          ]);
          break;
        case 'targets':
          b.add(
            'body',
            [-1, 1].map((i) => at(cyl(0.7, 0.7, 0.12, accent, 10), i * 1.0, 1.2, hw + 0.9)),
          );
          b.add(
            'body',
            [-1, 1].map((i) => at(box(0.12, 1.2, 0.12, 0x4b3220), i * 1.0, 0, hw + 0.9)),
          );
          break;
      }
      b.add('team_trim', at(box(hw * 2 + 0.2, 0.12, hw * 2 + 0.2, 0xffffff, 0), 0, h - 0.1, 0));
      b.add('team_primary', at(banner(0.7, 1.6, 0xffffff), -hw * 0.6, h - 1.9, hw + 0.12));
      return { root: b.build() };
    },
  };
}

/** Barricade in a destroyed gate's gap (CHANGES_v1_1 §6): planks, crossed stakes, 4 m wide. */
const BARRICADE: ModelDef = {
  id: 'struct.barricade',
  category: 'struct',
  note: 'Barricade 4 m wide, 3 m high: plank wall with crossed stakes and a team trim',
  build() {
    const b = new ModelBuilder('barricade');
    b.add('body', [
      ...[0, 1, 2, 3].map((i) => at(bevelBox(3.8, 0.6, 0.35, 0.04, 0x6b4a2a), 0, i * 0.7, 0)),
      ...[-1.6, 0, 1.6].map((x) => at(box(0.3, 3.0, 0.4, 0x4b3220), x, 0, -0.25)),
      ...[-1, 1].map((x) => at(cyl(0.12, 0.12, 2.6, 0x8b6a3e, 6), x, 0.4, 0.45)),
    ]);
    b.add('team_trim', at(box(3.9, 0.12, 0.4, 0xffffff, 0), 0, 2.85, 0));
    return { root: b.build() };
  },
};

/**
 * Pontoon bridge over the moat (DECISIONS 2026-12-11): 6 m long (X) × 3 m wide plank deck on
 * a row of barrel floats. The client fits it to the footprint and sinks it so the deck top
 * is at ground level while the floats stand in the water.
 */
const PONTOON: ModelDef = {
  id: 'struct.pontoon',
  category: 'struct',
  note: 'Pontoon bridge 6×3 m, 1.2 m high: plank deck on barrel floats, rope rails and a team stripe',
  build() {
    const b = new ModelBuilder('pontoon');
    const barrels = [-2.4, -0.8, 0.8, 2.4].flatMap((x) => [
      at(cyl(0.5, 0.5, 2.8, 0x5a3f22, 10), x, 0.62, 0, Math.PI / 2, 0, 0),
    ]);
    b.add('body', [
      ...barrels,
      ...[-1.3, 1.3].map((z) => at(box(6, 0.2, 0.16, 0x4b3220), 0, 0.85, z)),
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) =>
        at(bevelBox(0.46, 0.12, 3, 0.02, i % 2 ? 0x8b6a3e : 0x7a5a38), -2.75 + i * 0.5, 1.08, 0),
      ),
      ...[-1.45, 1.45].flatMap((z) =>
        [-2.8, 0, 2.8].map((x) => at(cyl(0.07, 0.07, 0.55, 0x4b3220, 6), x, 1.2, z)),
      ),
    ]);
    b.add('team_trim', [at(box(6, 0.06, 0.1, 0xffffff, 0), 0, 1.22, -1.45)]);
    return { root: b.build() };
  },
};

/** ATT watch tower (DECISIONS 2026-12-08): 2×2 m timber lookout, platform at 5 m, roof. */
const WATCH_TOWER: ModelDef = {
  id: 'struct.watchTower',
  category: 'struct',
  note: 'Watch tower 2×2 m, 7 m high: four log legs with cross braces, plank platform, railing, pyramid roof, team banner',
  build() {
    const b = new ModelBuilder('watchTower');
    const leg = 0.8;
    const top = 5;
    const corners = [-1, 1].flatMap((x) => [-1, 1].map((z) => [x * leg, z * leg] as const));
    b.add(
      'body',
      corners.map(([x, z]) => at(cyl(0.12, 0.16, top + 1.3, 0x6a4628, 6), x, 0, z)),
    );
    // Cross braces on two sides and a ladder on the front.
    b.add('body', [
      ...[-1, 1].map((s) => at(box(0.08, 0.08, 2.3, 0x4b3220), s * leg, top * 0.45, 0, 0.9, 0, 0)),
      ...[-1, 1].map((s) => at(box(2.3, 0.08, 0.08, 0x4b3220), 0, top * 0.45, s * leg, 0, 0, 0.9)),
      ...[-0.25, 0.25].map((x) => at(box(0.06, top, 0.06, 0x8b6a3e), x, 0, leg + 0.35)),
      ...Array.from({ length: 9 }, (_, i) =>
        at(box(0.56, 0.05, 0.05, 0x8b6a3e), 0, 0.5 + i * 0.55, leg + 0.35),
      ),
    ]);
    b.add('body', [
      at(box(2.1, 0.18, 2.1, 0x7a5230), 0, top, 0),
      ...[-1, 1].map((s) => at(box(2.0, 0.08, 0.08, 0x4b3220), 0, top + 0.9, s * 0.98)),
      ...[-1, 1].map((s) => at(box(0.08, 0.08, 2.0, 0x4b3220), s * 0.98, top + 0.9, 0)),
    ]);
    b.add('body', at(cyl(0.05, 1.6, 1.1, 0x4b3220, 4), 0, top + 1.3, 0, 0, Math.PI / 4, 0));
    b.add('team_trim', at(box(2.15, 0.1, 2.15, 0xffffff, 0), 0, top + 0.18, 0));
    // Flag pole on the roof apex, banner hanging from its top.
    b.add('body', at(cyl(0.03, 0.03, 1.5, 0x4b3220, 5), 0, top + 2.2, 0));
    b.add('team_primary', at(banner(0.5, 0.7, 0xffffff), 0.27, top + 3.65, 0));
    return { root: b.build() };
  },
};

export const BUILDING_MODELS: ModelDef[] = [
  ...Object.entries(BUILDING_SPECS).map(([id, s]) => building(id, s)),
  BARRICADE,
  PONTOON,
  WATCH_TOWER,
];
