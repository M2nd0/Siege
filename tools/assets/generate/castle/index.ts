/**
 * Castle pieces, towers, traps, gates, ladder and the core crystal (TECH_PLAN §14.3).
 * Sizes follow the sim footprints (1 cell = 1 m); walls have 3 damage stages + rubble.
 */
import { Vector3, type Group } from 'three';
import { ModelBuilder } from '../lib/builder';
import { P } from '../lib/gear';
import {
  DEG,
  at,
  ball,
  banner,
  bevelBox,
  box,
  crenels,
  crystal,
  cyl,
  lathe,
  rope,
  stoneBlockWall,
  type Geo,
} from '../lib/parts';
import type { ModelDef } from '../types';
import { addRubble, addWallStages, type WallOpts } from './wall';
import { wheel } from '../siege';

const def = (
  id: string,
  category: ModelDef['category'],
  note: string,
  build: ModelDef['build'],
): ModelDef => ({
  id,
  category,
  note,
  build,
});
const done = (b: ModelBuilder): { root: Group } => ({ root: b.build() });

const ring = (n: number, r: number, f: (a: number, x: number, z: number) => Geo): Geo[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return f(a, Math.sin(a) * r, Math.cos(a) * r);
  });

// ---------------------------------------------------------------- walls and gates

function wall(id: string, note: string, o: WallOpts): ModelDef {
  return def(id, 'struct', note, () => {
    const b = new ModelBuilder(id);
    addWallStages(b, o);
    return done(b);
  });
}

/** Wooden double door filling an opening: closed and open leaves as separate nodes. */
function doors(b: ModelBuilder, hw: number, h: number, d: number, wood: number, z = 0): void {
  b.node('door_closed', 'root', [0, 0, 0]);
  const leaf = (x0: number, x1: number): Geo[] => {
    const w = x1 - x0;
    const out: Geo[] = [];
    const n = Math.max(2, Math.round(w / 0.35));
    for (let i = 0; i < n; i++)
      out.push(at(box((w / n) * 0.96, h, d * 0.5, wood), x0 + (w / n) * (i + 0.5), 0, z));
    return out;
  };
  b.add('body', [...leaf(-hw, 0), ...leaf(0, hw)], 'door_closed');
  b.add(
    'metal',
    [0.25, 0.7].map((k) => at(box(hw * 2, 0.16, d * 0.56, P.iron), 0, h * k, z)),
    'door_closed',
  );
  b.add('metal', at(ball(0.1, P.darkSteel, 5), 0.2, h * 0.5, z + d * 0.28), 'door_closed');
  // Open: two leaves swung back 90° against the wall faces.
  b.node('door_open', 'root', [0, 0, 0]);
  for (const s of [-1, 1]) {
    const leafOpen = leaf(0, hw).map((g) =>
      at(g, 0, 0, 0, 0, s * (Math.PI / 2)).translate(s * hw, 0, 0),
    );
    b.add('body', leafOpen, 'door_open');
    b.add(
      'metal',
      [0.25, 0.7].map((k) =>
        at(
          box(0.16, 0.16, hw, P.iron),
          s * hw - (s * d) / 4,
          h * k,
          s === 1 ? hw / 2 : -hw / 2 + 0,
        ),
      ),
      'door_open',
    );
  }
}

function gatehouse(id: string, note: string, o: WallOpts, wood: number): ModelDef {
  return def(id, 'struct', note, () => {
    const b = new ModelBuilder(id);
    addWallStages(b, {
      ...o,
      opening: { hw: Math.min(1.1, o.w * 0.28), h: Math.min(3.2, o.h * 0.6) },
    });
    doors(b, Math.min(1.1, o.w * 0.28), Math.min(3.2, o.h * 0.6), o.d, wood);
    return done(b);
  });
}

// ---------------------------------------------------------------- towers

/** Round stone tower body from stacked lathe rings with arrow slits. */
function towerBody(b: ModelBuilder, r: number, h: number, color: number, node = 'root'): void {
  const prof: [number, number][] = [
    [r * 1.12, 0],
    [r * 1.12, 0.6],
    [r, 0.9],
    [r * 0.9, h - 0.9],
    [r * 1.05, h - 0.6],
    [r * 1.15, h - 0.3],
    [r * 1.15, h],
  ];
  b.add('body', lathe(prof, color, 12), node);
  b.add('body', at(cyl(r * 1.1, r * 1.1, 0.25, P.stone, 12), 0, 0, 0), node);
  // Slits
  b.add(
    'body',
    ring(4, r * 0.93, (a, x, z) => at(box(0.12, 0.8, 0.12, P.dark, 0), x, h * 0.45, z, 0, a)),
    node,
  );
  b.add(
    'body',
    ring(8, r * 1.1, (a, x, z) => at(box(r * 0.55, 0.7, 0.4, color), x, h, z, 0, a)).filter(
      (_, i) => i % 2 === 0,
    ),
    node,
  );
}

// ---------------------------------------------------------------- models

export const CASTLE_MODELS: ModelDef[] = [
  wall(
    'struct.map_wall',
    'Map wall segment 4×1.5×8 m: stone blocks, crenels, team coping, 3 damage stages + rubble',
    {
      w: 4,
      h: 8,
      d: 1.5,
      color: 0x8d8a83,
      seed: 11,
    },
  ),
  wall(
    'struct.map_wall_weak',
    'Weak west wall: warmer cracked stone, ragged top, 3 stages + rubble',
    {
      w: 4,
      h: 8,
      d: 1.5,
      color: 0x9b8a6e,
      seed: 23,
      weak: true,
    },
  ),
  wall('struct.map_inner_wall', 'Inner keep wall: dark stone, 3 stages + rubble', {
    w: 4,
    h: 8,
    d: 1.5,
    color: 0x6f6c68,
    seed: 37,
  }),
  gatehouse(
    'struct.map_gate',
    'Outer gate segment: arched stone wall with iron-banded double door (door_closed / door_open nodes)',
    {
      w: 4,
      h: 8,
      d: 1.5,
      color: 0x8d8a83,
      seed: 41,
    },
    P.darkWood,
  ),
  gatehouse(
    'struct.map_inner_gate',
    'Inner gate segment: dark stone with a reinforced wooden door',
    {
      w: 4,
      h: 8,
      d: 1.5,
      color: 0x6f6c68,
      seed: 53,
    },
    0x5a3a22,
  ),
  wall('struct.stoneWall', 'Defender stone wall 2×1×4 m (3 damage stages + rubble)', {
    w: 2,
    h: 4,
    d: 1,
    color: 0xa29e95,
    seed: 61,
    crenel: false,
  }),
  def(
    'struct.woodWall',
    'struct',
    'Defender wood wall 2×1×3 m: palisade of pointed logs with binding',
    () => {
      const b = new ModelBuilder('woodWall');
      for (const st of [0, 1, 2]) {
        const node = `stage_${st}`;
        b.node(node, 'root', [0, 0, 0]);
        const logs: Geo[] = [];
        for (let i = 0; i < 5; i++) {
          const x = -0.8 + i * 0.4;
          const hh = st === 0 ? 3 : st === 1 ? 3 - (i % 2) * 0.9 : 1.2 + (i % 3) * 0.5;
          logs.push(at(cyl(0.17, 0.2, hh, P.wood, 6), x, 0, (i % 2) * 0.06));
          if (st < 2) logs.push(at(cyl(0, 0.17, 0.4, P.wood, 6), x, hh, (i % 2) * 0.06));
        }
        b.add('body', logs, node);
        b.add(
          'body',
          [0.8, 1.9].map((y) => at(box(2.0, 0.14, 0.14, P.darkWood), 0, y, 0.22)),
          node,
        );
        b.add('team_trim', at(box(2.05, 0.12, 0.3, 0xffffff, 0), 0, 2.4, 0), node);
      }
      addRubble(b, { w: 2, d: 1, color: P.wood, seed: 71 });
      return done(b);
    },
  ),
  def(
    'struct.gate',
    'struct',
    'Defender wooden gate 4×1×4 m: stone posts, iron-banded doors (door_closed / door_open nodes)',
    () => {
      const b = new ModelBuilder('gate');
      b.add(
        'body',
        [-1, 1].map((s) => at(bevelBox(0.8, 4.4, 1, 0.05, P.stone), s * 1.6, 0, 0)),
      );
      b.add('body', at(bevelBox(4.4, 0.6, 1.0, 0.05, P.stone), 0, 3.6, 0));
      b.add('team_trim', at(box(4.5, 0.12, 1.1, 0xffffff, 0), 0, 3.55, 0));
      b.add('body', crenels(4.4, 1, 4.2, P.stone, 4));
      doors(b, 1.2, 3.5, 1.0, P.wood);
      return done(b);
    },
  ),
  def(
    'struct.reinforcementGate',
    'struct',
    'Reinforcement gate 4×4×4 m: stone gatehouse with iron portcullis (portcullis_down / portcullis_up nodes)',
    () => {
      const b = new ModelBuilder('reinforcementGate');
      b.add('body', [
        at(bevelBox(1.0, 4.2, 4, 0.06, 0x7d7a72), -1.5, 0, 0),
        at(bevelBox(1.0, 4.2, 4, 0.06, 0x7d7a72), 1.5, 0, 0),
        at(bevelBox(4, 0.9, 4, 0.06, 0x7d7a72), 0, 3.3, 0),
      ]);
      b.add('body', crenels(4, 4, 4.2, 0x7d7a72, 4));
      b.add('team_trim', at(box(4.1, 0.12, 4.1, 0xffffff, 0), 0, 3.25, 0));
      const bars = (y0: number): Geo[] => [
        ...Array.from({ length: 6 }, (_, i) =>
          at(cyl(0.05, 0.05, 3.2, P.iron, 5), -1.0 + i * 0.4, y0, 1.5),
        ),
        ...[0.6, 1.8, 2.8].map((y) => at(box(2.2, 0.1, 0.1, P.iron), 0, y0 + y, 1.5)),
      ];
      b.node('portcullis_down', 'root', [0, 0, 0]);
      b.add('metal', bars(0), 'portcullis_down');
      b.node('portcullis_up', 'root', [0, 0, 0]);
      b.add('metal', bars(3.0), 'portcullis_up');
      doors(b, 1.0, 3.0, 1.2, P.darkWood, -0.5);
      return done(b);
    },
  ),
  def(
    'struct.arrowTower',
    'struct',
    'Arrow tower 3×3×8 m: round stone tower, crenellated platform, slits, team banner',
    () => {
      const b = new ModelBuilder('arrowTower');
      towerBody(b, 1.3, 8, P.stone);
      b.add('team_trim', at(cyl(1.32, 1.32, 0.18, 0xffffff, 12, 0), 0, 6.6, 0));
      b.add('team_primary', at(banner(0.7, 1.8, 0xffffff), 0, 6.4, 1.28));
      b.add('body', at(cyl(1.0, 1.0, 0.2, P.darkWood, 12), 0, 7.2, 0));
      b.add('body', at(cyl(0.04, 0.04, 1.4, P.darkWood, 5), 0, 8, 0));
      b.add('team_primary', at(extrude2(0.6, 0.4), 0.3, 8.9, 0));
      return done(b);
    },
  ),
  def(
    'struct.ballista',
    'struct',
    'Ballista tower 3×3×6 m: timber frame, platform, aimable ballista (node ballista_head)',
    () => {
      const b = new ModelBuilder('ballista');
      const post = (x: number, z: number): Geo => at(box(0.3, 5.4, 0.3, P.darkWood), x, 0, z);
      b.add('body', [post(-1.2, -1.2), post(1.2, -1.2), post(-1.2, 1.2), post(1.2, 1.2)]);
      b.add(
        'body',
        [1.4, 3.4].flatMap((y) => [
          at(box(2.6, 0.14, 0.14, P.wood), 0, y, -1.2),
          at(box(2.6, 0.14, 0.14, P.wood), 0, y, 1.2),
          at(box(0.14, 0.14, 2.6, P.wood), -1.2, y, 0),
          at(box(0.14, 0.14, 2.6, P.wood), 1.2, y, 0),
        ]),
      );
      b.add(
        'body',
        [-1, 1].flatMap((s) => [
          at(rope(new Vector3(-1.2, 1.4, s * 1.2), new Vector3(1.2, 3.4, s * 1.2), 0.05, P.wood)),
          at(rope(new Vector3(1.2, 1.4, s * 1.2), new Vector3(-1.2, 3.4, s * 1.2), 0.05, P.wood)),
        ]),
      );
      b.add('body', at(box(3.0, 0.2, 3.0, P.wood), 0, 5.4, 0));
      b.add('team_trim', at(box(3.1, 0.14, 3.1, 0xffffff, 0), 0, 5.55, 0));
      b.add(
        'body',
        [-1, 1].map((s) => at(box(3.0, 0.7, 0.1, P.wood), 0, 5.6, s * 1.45)),
      );
      b.node('ballista_head', 'root', [0, 5.7, 0]);
      b.add(
        'body',
        [
          at(box(0.2, 0.2, 1.5, P.darkWood), 0, 5.9, 0.1),
          at(box(0.3, 0.5, 0.3, P.wood), 0, 5.6, 0),
        ],
        'ballista_head',
      );
      b.add(
        'body',
        [-1, 1].map((s) => at(box(1.1, 0.1, 0.12, P.wood), s * 0.55, 5.95, 0.55, 0, s * 0.35)),
        'ballista_head',
      );
      b.add(
        'cloth',
        rope(new Vector3(-1.0, 5.95, 0.3), new Vector3(1.0, 5.95, 0.3), 0.012, P.rope),
        'ballista_head',
      );
      b.add(
        'metal',
        [
          at(cyl(0, 0.05, 0.3, P.steel, 5), 0, 5.96, 1.0, Math.PI / 2),
          at(cyl(0.02, 0.02, 0.9, P.wood, 5), 0, 5.96, 0.55, Math.PI / 2),
        ],
        'ballista_head',
      );
      b.add('team_primary', at(banner(0.5, 1.2, 0xffffff), 1.4, 5.5, 1.45), 'root');
      return done(b);
    },
  ),
  def(
    'struct.magicTower',
    'struct',
    'Magic tower 3×3×8 m: purple stone tower, rune bands, spire, floating crystal (node orb)',
    () => {
      const b = new ModelBuilder('magicTower');
      towerBody(b, 1.25, 7, 0x6d6680);
      b.add('body', at(cyl(1.5, 1.2, 0.3, 0x56506a, 12), 0, 6.9, 0));
      b.add('body', at(cyl(0, 1.25, 1.8, 0x3b2d6b, 12), 0, 7.2, 0));
      b.add(
        'glow_magic',
        ring(8, 1.12, (a, x, z) =>
          at(box(0.12, 0.7, 0.03, 0xffffff, 0), x, 2.0 + (Math.round(a * 4) % 2) * 1.6, z, 0, a),
        ),
      );
      b.add('team_trim', at(cyl(1.3, 1.3, 0.14, 0xffffff, 12, 0), 0, 5.4, 0));
      b.add('team_primary', at(banner(0.6, 1.5, 0xffffff), 0, 5.2, 1.22));
      b.node('orb', 'root', [0, 8.1, 0]);
      b.add('glow_magic', [at(crystal(0.28, 0.9, 0xffffff), 0, 7.7, 0)], 'orb');
      b.add(
        'glow_magic',
        ring(3, 0.55, (_a, x, z) => at(crystal(0.08, 0.28, 0xffffff), x, 7.8, z)),
        'orb',
      );
      return done(b);
    },
  ),
  def(
    'struct.listeningPost',
    'struct',
    'Listening post 2×2×4 m: stilted wooden hut with a big horn (ear trumpet) and lantern',
    () => {
      const b = new ModelBuilder('listeningPost');
      b.add(
        'body',
        [-1, 1].flatMap((x) =>
          [-1, 1].map((z) => at(box(0.18, 2.6, 0.18, P.darkWood), x * 0.8, 0, z * 0.8)),
        ),
      );
      b.add('body', [
        at(box(2.0, 0.16, 2.0, P.wood), 0, 2.6, 0),
        at(box(1.7, 1.0, 1.7, P.wood), 0, 2.75, 0),
      ]);
      b.add('team_trim', at(box(1.8, 0.12, 1.8, 0xffffff, 0), 0, 3.0, 0));
      b.add('body', at(cyl(0, 1.5, 0.9, P.darkWood, 4), 0, 3.75, 0, 0, Math.PI / 4));
      b.add('metal', [
        at(cyl(0.45, 0.06, 0.9, P.gold, 8), 0.9, 3.0, 0.2, 0, 0, -Math.PI / 2 + 0.5),
        at(cyl(0.05, 0.05, 0.4, P.iron, 5), 0.5, 3.0, 0.2, 0, 0, -Math.PI / 2),
      ]);
      b.add('glow_gold', at(ball(0.08, 0xffffff, 5), -0.9, 2.5, 0.9));
      b.add(
        'body',
        Array.from({ length: 8 }, (_, i) =>
          at(box(0.7, 0.05, 0.05, P.wood), -0.8 + 0, 0.3 + i * 0.3, 0.55 + 0.3, 0.0),
        ),
      );
      return done(b);
    },
  ),
  def('struct.spikes', 'struct', 'Spike trap 2×2 m: timber frame with 16 steel spikes', () => {
    const b = new ModelBuilder('spikes');
    b.add('body', [
      at(box(2.0, 0.12, 2.0, P.darkWood), 0, 0, 0),
      ...[-0.9, 0.9].flatMap((s) => [
        at(box(2.0, 0.2, 0.14, P.wood), 0, 0, s),
        at(box(0.14, 0.2, 2.0, P.wood), s, 0, 0),
      ]),
    ]);
    const sp: Geo[] = [];
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++)
        sp.push(
          at(
            cyl(0, 0.09, 0.7, P.steel, 5),
            -0.6 + i * 0.4,
            0.1,
            -0.6 + j * 0.4,
            ((j % 2) - 0.5) * 0.12,
          ),
        );
    b.add('metal', sp);
    return done(b);
  }),
  def(
    'struct.burningOil',
    'struct',
    'Burning oil trap 1×1 m: iron cauldron on a tripod with glowing oil',
    () => {
      const b = new ModelBuilder('burningOil');
      b.add('metal', [
        at(
          lathe(
            [
              [0.1, 0.5],
              [0.32, 0.55],
              [0.45, 0.85],
              [0.42, 1.0],
              [0.4, 1.0],
            ],
            P.iron,
            10,
          ),
          0,
          0,
          0,
        ),
        at(cyl(0.44, 0.44, 0.06, P.darkSteel, 10), 0, 0.97, 0),
      ]);
      b.add(
        'body',
        [0, 1, 2].map((i) =>
          at(
            cyl(0.03, 0.04, 0.85, P.darkWood, 5),
            Math.sin((i * 2 * Math.PI) / 3) * 0.3,
            0,
            Math.cos((i * 2 * Math.PI) / 3) * 0.3,
            Math.cos((i * 2 * Math.PI) / 3) * 0.25,
            0,
            -Math.sin((i * 2 * Math.PI) / 3) * 0.25,
          ),
        ),
      );
      b.add('glow_fire', [
        at(cyl(0.38, 0.38, 0.04, 0xffffff, 10, 0), 0, 0.96, 0),
        at(crystal(0.12, 0.4, 0xffffff), 0, 1.0, 0),
      ]);
      return done(b);
    },
  ),
  def(
    'struct.iceRune',
    'struct',
    'Ice rune trap 2×2 m: carved stone disc with glowing blue runes and ice crystals',
    () => {
      const b = new ModelBuilder('iceRune');
      b.add('body', at(cyl(0.95, 1.0, 0.14, 0x2a3a48, 12), 0, 0, 0));
      b.add('glow_ice', [
        at(cyl(0.7, 0.7, 0.03, 0xffffff, 6, 0), 0, 0.14, 0, 0, 0.3),
        ...ring(6, 0.82, (a, x, z) => at(box(0.12, 0.03, 0.34, 0xffffff, 0), x, 0.14, z, 0, a)),
      ]);
      b.add(
        'glow_ice',
        ring(5, 0.45, (a, x, z) =>
          at(crystal(0.1, 0.45 + (a % 1) * 0.3, 0xffffff), x, 0.14, z, 0.1, a),
        ),
      );
      return done(b);
    },
  ),
  def(
    'struct.trapdoor',
    'struct',
    'Trapdoor trap 2×2 m: ground-level plank door with iron ring in a stone frame (node door)',
    () => {
      const b = new ModelBuilder('trapdoor');
      b.add(
        'body',
        [-1, 1].flatMap((s) => [
          at(box(2.1, 0.12, 0.18, P.stone), 0, 0, s * 0.96),
          at(box(0.18, 0.12, 2.1, P.stone), s * 0.96, 0, 0),
        ]),
      );
      b.add('body', at(box(1.7, 0.04, 1.7, P.dark), 0, 0, 0));
      b.node('door', 'root', [0, 0.12, -0.85]);
      b.add(
        'body',
        Array.from({ length: 5 }, (_, i) =>
          at(box(0.32, 0.08, 1.7, P.wood), -0.68 + i * 0.34, 0.04, 0),
        ),
        'door',
      );
      b.add(
        'metal',
        [
          at(box(1.7, 0.06, 0.1, P.iron), 0, 0.1, -0.4),
          at(box(1.7, 0.06, 0.1, P.iron), 0, 0.1, 0.4),
          at(cyl(0.12, 0.12, 0.03, P.iron, 8), 0, 0.12, 0.7, 0),
        ],
        'door',
      );
      return done(b);
    },
  ),
  def(
    'struct.ladder',
    'struct',
    'Siege ladder 9.5 m: two rails, 24 rungs, iron hooks and team-colour top cloth',
    () => {
      const b = new ModelBuilder('ladder');
      const L = 9.5;
      b.add(
        'body',
        [-0.35, 0.35].map((x) => at(box(0.12, L, 0.12, P.wood), x, 0, 0)),
      );
      b.add(
        'body',
        Array.from({ length: 24 }, (_, i) =>
          at(cyl(0.035, 0.035, 0.7, P.rope, 5), 0, 0.3 + i * 0.38, 0, 0, 0, Math.PI / 2),
        ),
      );
      b.add(
        'metal',
        [-0.35, 0.35].map((x) => at(cyl(0, 0.08, 0.35, P.iron, 5), x, L - 0.1, 0.1, 0.9)),
      );
      b.add('team_primary', at(banner(0.5, 0.6, 0xffffff), 0, L - 0.3, 0.09));
      return done(b);
    },
  ),
  def(
    'struct.core',
    'struct',
    'Core crystal 4×4 m: stepped stone dais with runes, floating crystal (node crystal) and shards',
    () => {
      const b = new ModelBuilder('core');
      b.add('body', [
        at(cyl(2.0, 2.2, 0.4, 0x6f6c68, 12), 0, 0, 0),
        at(cyl(1.6, 1.8, 0.4, 0x7d7a72, 12), 0, 0.4, 0),
        at(cyl(1.0, 1.3, 0.3, 0x8d8a83, 12), 0, 0.8, 0),
      ]);
      b.add(
        'glow_cyan',
        ring(8, 1.7, (a, x, z) => at(box(0.12, 0.03, 0.4, 0xffffff, 0), x, 0.8, z, 0, a)),
      );
      b.add(
        'metal',
        ring(4, 1.55, (a, x, z) => at(box(0.34, 1.7, 0.34, P.darkSteel), x, 0.8, z, 0, a)),
      );
      b.add(
        'glow_cyan',
        ring(4, 1.55, (a, x, z) => at(crystal(0.14, 0.4, 0xffffff), x, 2.5, z, 0, a)),
      );
      b.node('crystal', 'root', [0, 2.6, 0]);
      b.add(
        'glow_cyan',
        [
          at(crystal(0.7, 2.3, 0xffffff), 0, 1.5, 0),
          ...ring(5, 0.85, (a, x, z) => at(crystal(0.18, 0.7, 0xffffff), x, 1.2, z, 0.35, a)),
        ],
        'crystal',
      );
      return done(b);
    },
  ),

  // ------------------------------------------------------------ castle-only pieces
  def(
    'castle.bastion',
    'castle',
    'Corner bastion 8×8×10 m: round-cornered stone block with crenels, corner turrets and a team flag',
    () => {
      const b = new ModelBuilder('bastion');
      const blocks = stoneBlockWall(8, 9.3, 8, { color: 0x86827a, seed: 5 }).map((x) => x.geo);
      b.add('body', blocks);
      b.add('body', [
        ...crenels(8, 8, 9.3, 0x86827a, 6),
        ...crenels(8, 8, 9.3, 0x86827a, 6).map((g) => at(g, 0, 0, 0, 0, Math.PI / 2)),
      ]);
      b.add(
        'body',
        [-1, 1].flatMap((x) =>
          [-1, 1].map((z) => at(cyl(0.9, 1.0, 10.8, 0x86827a, 8), x * 3.7, 0, z * 3.7)),
        ),
      );
      b.add(
        'body',
        [-1, 1].flatMap((x) =>
          [-1, 1].map((z) => at(cyl(0, 1.1, 1.0, 0x5a3a22, 8), x * 3.7, 10.8, z * 3.7)),
        ),
      );
      b.add('team_trim', at(box(8.1, 0.2, 8.1, 0xffffff, 0), 0, 8.9, 0));
      b.add('body', at(cyl(0.05, 0.05, 2.4, P.darkWood, 5), 0, 9.3, 0));
      b.add('team_primary', at(banner(1.0, 0.7, 0xffffff), 0.5, 11.5, 0));
      return done(b);
    },
  ),
  def(
    'castle.bridge',
    'castle',
    'Bridge 6.5×8.4 m at the sim size (x = across the moat): full-width plank deck 2.36 m above the base (the base sits under the moat floor), stone side facings, timber rails outside the 8 m walkway',
    () => {
      const b = new ModelBuilder('bridge');
      const L = 6.5; // length across the moat (x)
      const W = 8; // walkable width (z), the sim bridge rect
      const DECK = 2.36; // deck top above the model base
      // Deck: planks laid across the walkway, butt to butt, two wood tones.
      const n = 16;
      const pw = L / n;
      b.add(
        'body',
        Array.from({ length: n }, (_, i) =>
          at(
            box(pw - 0.03, 0.14, W, i % 2 ? P.wood : 0x6a4628, 0.1),
            -L / 2 + pw * (i + 0.5),
            DECK - 0.14,
            0,
          ),
        ),
      );
      // Stone side facings from the moat floor up to the deck: hide the bank under the bridge.
      b.add(
        'body',
        [-1, 1].map((s) =>
          at(bevelBox(L, DECK - 0.1, 0.4, 0.05, P.stone), 0, 0, s * (W / 2 + 0.0)),
        ),
      );
      // Kerb beams along both edges of the deck.
      b.add(
        'body',
        [-1, 1].map((s) => at(box(L, 0.18, 0.22, P.darkWood), 0, DECK, s * (W / 2 + 0.05))),
      );
      // Rails outside the walkway: posts, a top rail and a mid rope.
      const posts = [-3, -1.5, 0, 1.5, 3];
      b.add(
        'body',
        posts.flatMap((x) =>
          [-1, 1].map((s) => at(box(0.16, 1.05, 0.16, P.darkWood), x, DECK, s * (W / 2 + 0.1))),
        ),
      );
      b.add(
        'body',
        [-1, 1].map((s) => at(box(6.3, 0.12, 0.14, P.wood), 0, DECK + 1.0, s * (W / 2 + 0.1))),
      );
      b.add(
        'cloth',
        [-1, 1].map((s) =>
          rope(
            new Vector3(-3, DECK + 0.55, s * (W / 2 + 0.1)),
            new Vector3(3, DECK + 0.55, s * (W / 2 + 0.1)),
            0.03,
            P.rope,
          ),
        ),
      );
      // Stone end posts at the four corners.
      b.add(
        'body',
        [-1, 1].flatMap((x) =>
          [-1, 1].map((s) =>
            at(
              bevelBox(0.45, DECK + 1.25, 0.45, 0.05, P.stone),
              x * (L / 2 - 0.2),
              0,
              s * (W / 2 + 0.1),
            ),
          ),
        ),
      );
      b.add('team_trim', at(box(6.3, 0.04, 0.16, 0xffffff, 0), 0, DECK + 1.12, W / 2 + 0.1));
      return done(b);
    },
  ),
  def(
    'castle.keep_tower',
    'castle',
    'Inner keep tower 5×5×14 m: square stone tower, crenels, pointed team-colour roof',
    () => {
      const b = new ModelBuilder('keep_tower');
      b.add(
        'body',
        stoneBlockWall(5, 12.8, 5, { color: 0x6f6c68, seed: 7, courseH: 1.6, blockW: 1.25 }).map(
          (x) => x.geo,
        ),
      );
      b.add('body', [
        ...crenels(5, 5, 12.8, 0x6f6c68, 4),
        ...crenels(5, 5, 12.8, 0x6f6c68, 4).map((g) => at(g, 0, 0, 0, 0, Math.PI / 2)),
      ]);
      b.add('team_primary', at(cyl(0, 3.2, 2.6, 0xffffff, 4), 0, 13.5, 0, 0, Math.PI / 4));
      b.add(
        'body',
        [0.25, 0.5, 0.75].flatMap((k) => [
          at(box(0.3, 1.0, 0.1, P.dark, 0), 0, 12.8 * k, 2.52),
          at(box(0.1, 1.0, 0.3, P.dark, 0), 2.52, 12.8 * k, 0),
        ]),
      );
      b.add('body', at(box(1.3, 2.4, 0.2, 0x5a3a22), 0, 0, 2.5));
      return done(b);
    },
  ),
  def(
    'castle.keep_wall',
    'castle',
    'Inner keep wall 6×2×6 m: thick stone wall with crenels and a walkway',
    () => {
      const b = new ModelBuilder('keep_wall');
      b.add(
        'body',
        stoneBlockWall(6, 5.3, 2, { color: 0x6f6c68, seed: 17 }).map((x) => x.geo),
      );
      b.add('body', crenels(6, 2, 5.3, 0x6f6c68, 5));
      b.add('team_trim', at(box(6.1, 0.14, 2.1, 0xffffff, 0), 0, 5.2, 0));
      return done(b);
    },
  ),
  def(
    'castle.stairs',
    'castle',
    'Stairs 3×4×4 m: stone steps up to the wall-walk with a side parapet',
    () => {
      const b = new ModelBuilder('stairs');
      b.add(
        'body',
        Array.from({ length: 8 }, (_, i) =>
          at(bevelBox(3, 0.5 * (i + 1), 0.5, 0.04, 0x8d8a83), 0, 0, -1.75 + i * 0.5),
        ),
      );
      b.add('body', at(box(0.3, 4.4, 4.0, 0x7d7a72), 1.6, 0, 0, 0.0));
      return done(b);
    },
  ),
];

function extrude2(w: number, h: number): Geo {
  return at(box(w, h, 0.03, 0xffffff, 0), 0, 0, 0);
}

void DEG;
void wheel;
