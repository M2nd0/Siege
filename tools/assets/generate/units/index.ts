/** Soldiers, guards and the troll (TECH_PLAN §14.3): `humanoid_v1` bodies with per-type gear. */
import { humanoid, type Humanoid, type HumanoidSpec } from '../lib/humanoid';
import {
  P,
  cape,
  censer,
  crossbow,
  hood,
  kettleHelm,
  lantern,
  longbow,
  mace,
  miningHelm,
  mitre,
  nasalHelm,
  place,
  placeHead,
  quiver,
  roundShield,
  shovel,
  sword,
  towerShield,
  trollTusks,
  robe,
} from '../lib/gear';
import { at, box, cyl, ball, bevelBox } from '../lib/parts';
import type { ModelDef } from '../types';

const base = (o: Partial<HumanoidSpec> & Pick<HumanoidSpec, 'tunic' | 'pants'>): HumanoidSpec => ({
  scale: 1,
  skin: P.skin,
  boots: P.leather,
  ...o,
});

function done(h: Humanoid, v: 'default' | 'heavy' | 'caster' | 'archer' | 'rogue' = 'default') {
  const r = h.finish(v);
  return { root: r.group, clips: r.clips };
}

/** Sword hangs in the right hand, blade forward-up. */
const holdRight = (h: Humanoid, item: ReturnType<typeof sword>, rx = 0.5): void =>
  place(h, 'hand_R', item, [0, -0.02, 0.03], [rx, 0, 0]);

const unit = (id: string, note: string, build: ModelDef['build']): ModelDef => ({
  id: `unit.${id}`,
  category: 'unit',
  note,
  build,
});

export const UNIT_MODELS: ModelDef[] = [
  unit(
    'swordsman',
    'Attacker infantry: mail coat, nasal helm, arming sword and round shield',
    () => {
      const h = humanoid(
        'swordsman',
        base({ tunic: 0x6d6a66, pants: 0x4a3f33, plate: 0x7c8087, bulk: 1.05 }),
      );
      placeHead(h, nasalHelm());
      holdRight(h, sword(0.85));
      place(h, 'forearm_L', roundShield(0.27), [0.07, -0.1, 0.12], [0, 0, 0]);
      return done(h);
    },
  ),
  unit('shieldbearer', 'Attacker tank: tower shield, kettle helm, short mace', () => {
    const h = humanoid(
      'shieldbearer',
      base({ tunic: 0x58554f, pants: 0x3c342c, plate: 0x5d6168, bulk: 1.15 }),
    );
    placeHead(h, kettleHelm());
    place(h, 'forearm_L', towerShield(0.78, 1.25), [0.1, 0.08, 0.2], [0, 0, 0]);
    holdRight(h, mace(), 0.4);
    return done(h);
  }),
  unit('archer', 'Attacker archer: green hood, longbow, quiver', () => {
    const h = humanoid('archer', base({ tunic: 0x4d5a36, pants: 0x4a3f33, bulk: 0.92 }));
    placeHead(h, hood(0x3f4d2c));
    place(h, 'hand_L', longbow(1.3), [0.0, 0.0, 0.1], [0, 0, 0]);
    place(h, 'chest', quiver(), [-0.08, 0.1, -0.16], [0, 0, 0]);
    return done(h, 'archer');
  }),
  unit(
    'worker',
    'Defender mason worker: hard hat and shovel, plain tunic (repairs structures)',
    () => {
      const h = humanoid('worker', base({ tunic: 0x8a7a5a, pants: 0x4a4038, bulk: 1.0 }));
      placeHead(h, miningHelm());
      holdRight(h, shovel(), 0.5);
      return done(h);
    },
  ),
  unit('sapper', 'Attacker sapper: mining helm with lamp, shovel, satchel', () => {
    const h = humanoid('sapper', base({ tunic: 0x6a5a3a, pants: 0x3a3a3a, bulk: 1.0 }));
    placeHead(h, miningHelm());
    holdRight(h, shovel(), 0.5);
    place(h, 'hand_L', lantern(), [0, -0.15, 0.02]);
    h.add(
      'body',
      at(bevelBox(0.26, 0.22, 0.1, 0.02, P.leather), 0.2, h.J.pelvis.y + 0.05, -0.1),
      'pelvis',
    );
    return done(h);
  }),
  unit('pontooner', 'Attacker pontooner: carpenter with a plank on the back and an axe', () => {
    const h = humanoid('pontooner', base({ tunic: 0x7a6a4a, pants: 0x4a3a2a, bulk: 1.0 }));
    placeHead(h, hood(0x5a4a32));
    holdRight(h, shovel(), 0.5);
    h.add(
      'body',
      at(bevelBox(0.5, 0.06, 1.0, 0.01, P.wood), 0, h.J.chest.y + 0.05, -0.26, 0.5),
      'chest',
    );
    return done(h);
  }),
  unit('sniper', 'Attacker sniper: hooded ghillie cloak, long heavy bow', () => {
    const h = humanoid('sniper', base({ tunic: 0x39422e, pants: 0x2f3626, bulk: 0.9 }));
    placeHead(h, hood(0x2f3626));
    cape(h, 0x33402a, 1.1, 0.55);
    place(h, 'hand_L', longbow(1.7), [0, 0, 0.12]);
    // Ragged cloth strips.
    for (const x of [-0.18, 0, 0.18])
      h.add(
        'cloth',
        at(box(0.05, 0.3, 0.01, 0x4a5a3a), x, h.J.chest.y - 0.25, h.J.chest.z - 0.19),
        'chest',
      );
    return done(h, 'archer');
  }),
  unit('troll', 'Attacker monster: 3.2 m hunched green brute with a tree-trunk club', () => {
    const h = humanoid(
      'troll',
      base({
        scale: 3.2 / 1.75,
        tunic: 0x6b7a56,
        pants: 0x4b3a2a,
        skin: 0x6b7a56,
        boots: 0x55604a,
        bulk: 1.55,
        hunch: 0.28,
        arm: 1.25,
      }),
    );
    placeHead(h, trollTusks());
    h.add(
      'body',
      at(
        box(0.3 * h.spec.scale, 0.18 * h.spec.scale, 0.2 * h.spec.scale, 0x4b3a2a),
        0,
        h.J.pelvis.y - 0.02,
        0.0,
      ),
      'pelvis',
    );
    // Club: tapered trunk with studs.
    place(
      h,
      'hand_R',
      [
        { mat: 'body', geo: at(cyl(0.2, 0.06, 1.7, P.darkWood, 8), 0, 0.0, 0, 0, 0, 0) },
        ...[0.5, 0.9, 1.3].flatMap((y, i) => [
          {
            mat: 'metal' as const,
            geo: at(
              cyl(0, 0.04, 0.12, P.iron, 5),
              0.12 * (i % 2 ? 1 : -1),
              y,
              0.08,
              0,
              0,
              i % 2 ? -1.5 : 1.5,
            ),
          },
        ]),
      ],
      [0, -0.1, 0.1],
      [0.6, 0, 0],
      h.spec.scale * 0.9,
    );
    // Warts on the shoulders and back.
    for (const [x, y, z] of [
      [0.35, 1.5, -0.1],
      [-0.3, 1.55, -0.15],
      [0.05, 1.35, -0.35],
    ] as const)
      h.add(
        'body',
        at(
          ball(0.07 * h.spec.scale, 0x5c6a49, 5),
          x * h.spec.scale,
          y * h.spec.scale,
          z * h.spec.scale,
        ),
        'chest',
      );
    return done(h, 'heavy');
  }),
  unit('footman', 'Defender guard: nasal helm, tabard, sword and round shield', () => {
    const h = humanoid(
      'footman',
      base({ tunic: 0x6d6a66, pants: 0x4a3f33, plate: 0x8a8f96, bulk: 1.08 }),
    );
    placeHead(h, nasalHelm(P.steel));
    holdRight(h, sword(0.8));
    place(h, 'forearm_L', roundShield(0.28), [0.07, -0.1, 0.12]);
    return done(h);
  }),
  unit('crossbowman', 'Defender guard: kettle helm, crossbow held forward', () => {
    const h = humanoid('crossbowman', base({ tunic: 0x5d5a50, pants: 0x3c342c, bulk: 1.0 }));
    placeHead(h, kettleHelm(P.iron));
    place(h, 'hand_R', crossbow(), [-0.02, 0.04, 0.2], [-0.2, 0, 0]);
    place(h, 'chest', quiver(), [0.09, 0.0, -0.16]);
    return done(h, 'archer');
  }),
  unit('wallArcher', 'Defender wall archer: kettle helm, longbow, quiver, team crest', () => {
    const h = humanoid('wallArcher', base({ tunic: P.iron, pants: 0x3c342c, bulk: 1.0 }));
    placeHead(h, kettleHelm(P.iron));
    place(h, 'hand_L', longbow(1.3), [0.0, 0.0, 0.1], [0, 0, 0]);
    place(h, 'chest', quiver(), [0.08, 0.1, -0.16], [0, 0, 0]);
    return done(h, 'archer');
  }),
  unit('priest', 'Defender support: long white robe, mitre, swinging censer', () => {
    const h = humanoid(
      'priest',
      base({ tunic: P.white, pants: P.white, bulk: 0.95, tunicMat: 'team_primary' }),
    );
    robe(h, P.white, 0.34);
    placeHead(h, mitre());
    place(h, 'hand_R', censer(), [0, -0.02, 0.05]);
    h.add(
      'metal',
      at(cyl(0.012, 0.012, 0.24, P.gold, 5), 0, h.J.chest.y - 0.1, h.J.chest.z + 0.13),
      'chest',
    );
    h.add(
      'metal',
      at(box(0.12, 0.025, 0.02, P.gold), 0, h.J.chest.y + 0.05, h.J.chest.z + 0.13),
      'chest',
    );
    return done(h, 'caster');
  }),
];
