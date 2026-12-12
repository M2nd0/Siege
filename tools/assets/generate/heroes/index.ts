/** The four heroes (TECH_PLAN §14.3): richer `humanoid_v1` bodies, ≤ 8000 triangles each. */
import { humanoid, type Humanoid, type HumanoidSpec } from '../lib/humanoid';
import {
  P,
  cape,
  cowl,
  dagger,
  greatHelm,
  greatsword,
  kiteShield,
  longbow,
  place,
  placeHead,
  quiver,
  robe,
  staff,
  wizardHat,
  hood,
} from '../lib/gear';
import { at, ball, bevelBox, box, crystal, cyl, extrude } from '../lib/parts';
import type { ModelDef } from '../types';

const spec = (o: Partial<HumanoidSpec> & Pick<HumanoidSpec, 'tunic' | 'pants'>): HumanoidSpec => ({
  scale: 1.03,
  skin: P.skin,
  boots: P.leather,
  ...o,
});
const done = (h: Humanoid, v: 'default' | 'heavy' | 'caster' | 'archer' | 'rogue') => {
  const r = h.finish(v);
  return { root: r.group, clips: r.clips };
};

/** Pauldrons, gorget and greaves for plate wearers. */
function plateExtras(h: Humanoid, color: number): void {
  const k = h.spec.scale;
  for (const s of ['L', 'R'] as const) {
    const ua = h.J[`upperArm_${s}`];
    const sh = h.J[`shin_${s}`];
    const fa = h.J[`forearm_${s}`];
    h.add(
      'metal',
      at(
        bevelBox(0.17 * k, 0.1 * k, 0.17 * k, 0.03 * k, color),
        ua.x * 1.15,
        ua.y - 0.04 * k,
        ua.z,
      ),
      `upperArm_${s}`,
    );
    h.add(
      'metal',
      at(cyl(0.05 * k, 0.045 * k, 0.2 * k, color, 8), fa.x, fa.y - 0.2 * k, fa.z),
      `forearm_${s}`,
    );
    h.add(
      'metal',
      at(cyl(0.065 * k, 0.05 * k, 0.32 * k, color, 8), sh.x, sh.y - 0.38 * k, sh.z),
      `shin_${s}`,
    );
  }
  h.add(
    'metal',
    at(cyl(0.08 * k, 0.1 * k, 0.07 * k, color, 8), 0, h.J.neck.y - 0.04 * k, h.J.neck.z),
    'neck',
  );
  h.add(
    'metal',
    at(bevelBox(0.3 * k, 0.1 * k, 0.2 * k, 0.03 * k, color), 0, h.J.pelvis.y - 0.04 * k, 0),
    'pelvis',
  );
}

export const HERO_MODELS: ModelDef[] = [
  {
    id: 'hero.knight',
    category: 'hero',
    note: 'Knight: full plate, great helm with plume, greatsword, kite shield, cape',
    build() {
      const h = humanoid(
        'knight',
        spec({ tunic: 0x6c727a, pants: 0x3c3f45, plate: 0x9aa2ab, bulk: 1.22, boots: 0x3c3f45 }),
      );
      plateExtras(h, 0x9aa2ab);
      placeHead(h, greatHelm(0xa7aeb6, true));
      cape(h, 0x5a1f1f, 1.15, 0.62);
      place(h, 'hand_R', greatsword(), [0, -0.02, 0.03], [0.4, 0, 0]);
      place(h, 'forearm_L', kiteShield(), [0.1, 0.0, 0.1], [0, 0, 0]);
      // Belt buckle and chest crest.
      h.add(
        'glow_gold',
        at(box(0.05, 0.05, 0.02, 0xffffff, 0), 0, h.J.pelvis.y + 0.05, 0.12),
        'pelvis',
      );
      h.add(
        'metal',
        at(crystal(0.04, 0.12, P.gold), 0, h.J.chest.y - 0.06, h.J.chest.z + 0.135),
        'chest',
      );
      return done(h, 'heavy');
    },
  },
  {
    id: 'hero.archer',
    category: 'hero',
    note: 'Archer (ranger): green hooded cloak, longbow, quiver, bracers',
    build() {
      const h = humanoid(
        'archer',
        spec({ tunic: 0x4a5a36, pants: 0x3c3a2a, bulk: 1.0, scale: 1.02, boots: 0x4b3220 }),
      );
      placeHead(h, hood(0x36502a));
      cape(h, 0x36502a, 1.0, 0.6);
      place(h, 'hand_L', longbow(1.45), [0, 0, 0.12]);
      place(h, 'chest', quiver(), [-0.08, 0.12, -0.17]);
      // Leather bracers and belt.
      for (const s of ['L', 'R'] as const) {
        const fa = h.J[`forearm_${s}`];
        h.add(
          'body',
          at(cyl(0.05, 0.045, 0.14, P.leather, 7), fa.x, fa.y - 0.18, fa.z),
          `forearm_${s}`,
        );
      }
      h.add('body', at(cyl(0.2, 0.2, 0.05, P.leather, 10), 0, h.J.pelvis.y + 0.04, 0), 'pelvis');
      return done(h, 'archer');
    },
  },
  {
    id: 'hero.mage',
    category: 'hero',
    note: 'Mage: purple robe with glowing runes, pointed hat, crystal staff',
    build() {
      const h = humanoid(
        'mage',
        spec({ tunic: 0x3b2d6b, pants: 0x3b2d6b, bulk: 0.95, scale: 1.02 }),
      );
      robe(h, 0x3b2d6b, 0.38);
      placeHead(h, wizardHat(0x2f2459));
      place(h, 'hand_R', staff(2.0, 'glow_magic'), [0, -0.02, 0.06], [0.1, 0, 0]);
      // Glowing rune discs around the hem and a belt sash.
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        h.add(
          'glow_magic',
          at(
            box(0.06, 0.1, 0.012, 0xffffff, 0),
            Math.sin(a) * 0.405,
            0.22,
            Math.cos(a) * 0.405,
            0,
            a,
          ),
          'pelvis',
        );
      }
      h.add('cloth', at(cyl(0.2, 0.2, 0.06, 0xb08a3a, 10), 0, h.J.pelvis.y + 0.05, 0), 'pelvis');
      // Floating spell orbs near the free hand.
      h.add(
        'glow_magic',
        at(ball(0.05, 0xffffff, 6), h.J.hand_L.x + 0.05, h.J.hand_L.y + 0.12, h.J.hand_L.z + 0.18),
        'hand_L',
      );
      return done(h, 'caster');
    },
  },
  {
    id: 'hero.thief',
    category: 'hero',
    note: 'Thief (rogue): dark hooded cloak, face mask, twin daggers, belt pouches',
    build() {
      const h = humanoid(
        'thief',
        spec({ tunic: 0x2c2f36, pants: 0x25272c, bulk: 0.92, scale: 1.0, boots: 0x1c1c1f }),
      );
      placeHead(h, cowl(0x202228));
      cape(h, 0x25272e, 0.95, 0.5);
      place(h, 'hand_R', dagger(), [0, -0.02, 0.03], [0.6, 0, 0]);
      place(h, 'hand_L', dagger(), [0, -0.02, 0.03], [0.6, 0, 0]);
      for (const x of [-0.18, 0.18])
        h.add(
          'body',
          at(bevelBox(0.09, 0.1, 0.07, 0.015, P.leather), x, h.J.pelvis.y - 0.02, 0.1),
          'pelvis',
        );
      h.add('body', at(cyl(0.18, 0.18, 0.045, P.leather, 10), 0, h.J.pelvis.y + 0.04, 0), 'pelvis');
      h.add(
        'team_primary',
        at(
          extrude(
            [
              [-0.06, 0],
              [0.06, 0],
              [0.0, -0.22],
            ],
            0.01,
            0xffffff,
          ),
          0,
          h.J.neck.y - 0.02,
          h.J.neck.z + 0.09,
        ),
        'neck',
      );
      return done(h, 'rogue');
    },
  },
];
