/** Siege machines (TECH_PLAN §14.3): plank, rope and wheel parts with named moving nodes. */
import { Vector3, type Group } from 'three';
import { ModelBuilder } from '../lib/builder';
import { P } from '../lib/gear';
import { DEG, at, ball, bevelBox, box, cyl, plank, rope, banner, extrude } from '../lib/parts';
import type { Geo } from '../lib/parts';
import type { ModelDef } from '../types';

/** Wheel with axle along X, rim and 6 spokes; centred on the origin. */
export function wheel(r: number, w: number, color = P.darkWood): Geo[] {
  const out: Geo[] = [at(cyl(r, r, w, color, 12, 0.1), -w / 2, 0, 0, 0, 0, -Math.PI / 2)];
  for (let i = 0; i < 3; i++)
    out.push(at(box(w * 1.1, 0.08, r * 1.9, P.wood, 0.05), 0, -0.04, 0, (i * Math.PI) / 3, 0, 0));
  out.push(at(cyl(r * 0.22, r * 0.22, w * 1.5, P.iron, 8), -w * 0.75, 0, 0, 0, 0, -Math.PI / 2));
  return out;
}

function addWheels(b: ModelBuilder, pts: [number, number, number][], r: number, w: number): void {
  pts.forEach(([x, y, z], i) => {
    const name = `wheel_${i}`;
    b.node(name, 'root', [x, y, z]);
    b.add(
      'body',
      wheel(r, w).map((g) => at(g, x, y, z)),
      name,
    );
  });
}

function done(b: ModelBuilder): { root: Group } {
  return { root: b.build() };
}

const def = (id: string, note: string, build: ModelDef['build']): ModelDef => ({
  id,
  category: 'siege',
  note,
  build,
});

export const SIEGE_MODELS: ModelDef[] = [
  def(
    'unit.ram',
    'Battering ram: roofed frame with team-coloured roof, swinging iron-capped log (node ram_log), 4 wheels',
    () => {
      const b = new ModelBuilder('ram');
      // Frame
      b.add('body', [
        at(box(2.0, 0.22, 3.6, P.wood), 0, 0.55, 0),
        ...[-0.9, 0.9].flatMap((x) =>
          [-1.5, 1.5].map((z) => at(box(0.14, 1.9, 0.14, P.darkWood), x, 0.6, z)),
        ),
        ...[-0.9, 0.9].map((x) => at(box(0.12, 0.14, 3.2, P.darkWood), x, 2.4, 0)),
        ...[-1.5, 1.5].map((z) => at(box(1.9, 0.14, 0.12, P.darkWood), 0, 2.4, z)),
        ...[-0.6, 0, 0.6].map((z) => at(box(1.9, 0.08, 0.5, P.wood), 0, 0.68, z * 2.2)),
      ]);
      b.add('team_primary', [
        at(box(2.4, 0.1, 1.9, 0xffffff, 0), 0, 2.45, 0.9, -0.28),
        at(box(2.4, 0.1, 1.9, 0xffffff, 0), 0, 2.45, -0.9, 0.28),
      ]);
      b.add('team_trim', at(box(2.5, 0.14, 0.14, 0xffffff, 0), 0, 2.85, 0));
      // Plank walls on the sides
      b.add(
        'body',
        [-1, 1].flatMap((s) =>
          [0.9, 1.4, 1.9].map((y) => at(box(0.06, 0.4, 3.0, P.wood), s * 0.95, y, 0)),
        ),
      );
      // Swinging log on chains
      b.node('ram_log', 'root', [0, 2.3, 0]);
      b.add('body', at(cyl(0.26, 0.26, 3.9, P.darkWood, 10), 0, 1.4, -0.2, Math.PI / 2), 'ram_log');
      b.add(
        'metal',
        [
          at(cyl(0.3, 0.26, 0.55, P.iron, 10), 0, 1.4, 1.95, Math.PI / 2),
          at(cyl(0, 0.3, 0.4, P.darkSteel, 10), 0, 1.4, 2.4, Math.PI / 2),
        ],
        'ram_log',
      );
      b.add(
        'metal',
        [-0.8, 0.8].flatMap((z) => [
          at(box(0.06, 0.06, 0.06, P.iron), 0, 2.3, z),
          rope(new Vector3(0, 2.3, z), new Vector3(0, 1.62, z), 0.025, P.iron),
        ]),
        'ram_log',
      );
      addWheels(
        b,
        [
          [-1.05, 0.4, -1.2],
          [1.05, 0.4, -1.2],
          [-1.05, 0.4, 1.2],
          [1.05, 0.4, 1.2],
        ],
        0.4,
        0.16,
      );
      return done(b);
    },
  ),
  def(
    'unit.catapult',
    'Catapult: timber frame, throwing arm with basket (node arm), counterweight, 4 wheels',
    () => {
      const b = new ModelBuilder('catapult');
      b.add('body', [
        at(box(2.2, 0.26, 3.2, P.wood), 0, 0.55, 0),
        ...[-0.8, 0.8].flatMap((x) =>
          [-0.3, 0.3].map((z) => at(box(0.2, 1.7, 0.2, P.darkWood), x, 0.6, z)),
        ),
        at(box(1.9, 0.18, 0.18, P.darkWood), 0, 2.1, 0),
        ...[-0.8, 0.8].map((x) => at(box(0.12, 0.12, 2.4, P.wood), x, 0.75, 0)),
        ...[-0.8, 0.8].flatMap((x) =>
          [-0.9, 0.9].map((z) => at(box(0.1, 1.2, 0.1, P.wood), x, 0.6, z * 1.2, z * 0.4, 0, 0)),
        ),
      ]);
      b.add('team_primary', at(box(1.4, 0.1, 0.9, 0xffffff, 0), 0, 0.72, 1.2));
      // Arm pivoting at the axle (0, 2.0, 0), cocked back
      b.node('arm', 'root', [0, 2.0, 0]);
      b.add('body', [at(box(0.2, 3.4, 0.2, P.darkWood, 0.1), 0, 2.0 - 1.1, 0, 0.25)], 'arm');
      b.add('body', [at(cyl(0.32, 0.22, 0.32, P.wood, 10), 0, 2.0 + 1.85, -0.9, 0.25)], 'arm');
      b.add('metal', [at(bevelBox(0.7, 0.55, 0.7, 0.05, P.iron), 0, 2.0 - 1.5, 0.45, 0.25)], 'arm');
      b.add('body', at(cyl(0.05, 0.05, 2.2, P.darkWood, 6), 0, 2.0, 0, 0, 0, Math.PI / 2), 'arm');
      b.add(
        'cloth',
        rope(new Vector3(0, 2.0 + 1.7, -0.8), new Vector3(0, 2.0 + 1.85, -0.9), 0.02, P.rope),
        'arm',
      );
      // Winch and rope
      b.add('body', at(cyl(0.12, 0.12, 1.5, P.darkWood, 6), 0, 0.95, -1.4, 0, 0, Math.PI / 2));
      b.add('cloth', rope(new Vector3(0, 0.95, -1.4), new Vector3(0, 1.0, -0.4), 0.02, P.rope));
      addWheels(
        b,
        [
          [-1.2, 0.42, -1.0],
          [1.2, 0.42, -1.0],
          [-1.2, 0.42, 1.0],
          [1.2, 0.42, 1.0],
        ],
        0.42,
        0.16,
      );
      return done(b);
    },
  ),
  def(
    'unit.siegeTower',
    'Siege tower: 9 m wooden tower with plank walls, arrow slits, drop ramp (node ramp), banner, 4 wheels',
    () => {
      const b = new ModelBuilder('siegeTower');
      const W = 3.4;
      const H = 9.0;
      const posts: Geo[] = [];
      for (const x of [-1, 1])
        for (const z of [-1, 1])
          posts.push(at(box(0.3, H, 0.3, P.darkWood), x * (W / 2 - 0.15), 0.6, z * (W / 2 - 0.15)));
      b.add('body', posts);
      // Plank cladding per storey with gaps for slits.
      const clad: Geo[] = [];
      for (let s = 0; s < 4; s++) {
        const y = 1.0 + s * 2.1;
        clad.push(at(box(W, 1.7, 0.12, P.wood), 0, y, -W / 2 + 0.06));
        clad.push(at(box(0.12, 1.7, W - 0.2, P.wood), -W / 2 + 0.06, y, 0));
        clad.push(at(box(0.12, 1.7, W - 0.2, P.wood), W / 2 - 0.06, y, 0));
        clad.push(at(box(W * 0.38, 1.7, 0.12, P.wood), -W * 0.31, y, W / 2 - 0.06));
        clad.push(at(box(W * 0.38, 1.7, 0.12, P.wood), W * 0.31, y, W / 2 - 0.06));
        clad.push(at(box(W, 0.18, W, P.darkWood), 0, y - 0.1, 0));
      }
      b.add('body', clad);
      b.add(
        'metal',
        [0, 1, 2].map((s) => at(box(W + 0.1, 0.08, W + 0.1, P.iron), 0, 2.0 + s * 2.1, 0)),
      );
      b.add('team_primary', [
        at(box(W + 0.3, 0.5, W + 0.3, 0xffffff, 0), 0, 9.6, 0),
        at(banner(1.4, 2.4, 0xffffff), 0, 11.4, -W / 2 - 0.1),
      ]);
      b.add('team_trim', at(box(W + 0.34, 0.12, W + 0.34, 0xffffff, 0), 0, 10.1, 0));
      b.add('body', at(cyl(0.05, 0.05, 2.0, P.darkWood, 5), 0, 9.6, -W / 2 - 0.1));
      // Drop ramp hinged at the front top of the 4th storey
      b.node('ramp', 'root', [0, 8.2, W / 2]);
      b.add(
        'body',
        [
          at(box(2.4, 0.14, 3.4, P.wood), 0, 8.2, W / 2 + 1.7),
          ...[-1.1, 1.1].map((x) => at(box(0.1, 0.5, 3.4, P.darkWood), x, 8.2, W / 2 + 1.7)),
        ],
        'ramp',
      );
      b.add(
        'cloth',
        [-1, 1].map((x) =>
          rope(new Vector3(x, 8.8, W / 2 + 0.05), new Vector3(x, 8.0, W / 2 + 1.5), 0.03, P.rope),
        ),
        'ramp',
      );
      // Ladder inside is visible through the open front
      addWheels(
        b,
        [
          [-1.5, 0.5, -1.3],
          [1.5, 0.5, -1.3],
          [-1.5, 0.5, 1.3],
          [1.5, 0.5, 1.3],
        ],
        0.5,
        0.2,
      );
      b.add('body', [
        at(
          extrude(
            [
              [-0.12, 0],
              [0.12, 0],
              [0.12, 0.3],
              [-0.12, 0.3],
            ],
            0.1,
            P.darkWood,
          ),
          0,
          0.1,
          W / 2,
        ),
      ]);
      void DEG;
      void plank;
      void ball;
      return done(b);
    },
  ),
];
