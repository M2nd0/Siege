/**
 * `humanoid_v1`: the shared skeleton (TECH_PLAN §14.3 / §11.8) and a parametric body made of
 * rigid parts, each 100 % skinned to one bone. Bone names match the ragdoll mapping.
 * Character faces +Z; `_L` is the character's left (+X). Rest pose is identity on every bone.
 */
import { Matrix4, Quaternion, Vector3, type AnimationClip, type Group } from 'three';
import { ModelBuilder, type MatName } from './builder';
import { at, ball, bevelBox, box, cyl, type Geo } from './parts';
import { makeClips } from './anims';

export const BONES = [
  'pelvis',
  'spine',
  'chest',
  'neck',
  'head',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'thigh_L',
  'shin_L',
  'foot_L',
  'thigh_R',
  'shin_R',
  'foot_R',
] as const;
export type Bone = (typeof BONES)[number];

const PARENT: Record<Bone, Bone | null> = {
  pelvis: null,
  spine: 'pelvis',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  upperArm_L: 'chest',
  forearm_L: 'upperArm_L',
  hand_L: 'forearm_L',
  upperArm_R: 'chest',
  forearm_R: 'upperArm_R',
  hand_R: 'forearm_R',
  thigh_L: 'pelvis',
  shin_L: 'thigh_L',
  foot_L: 'shin_L',
  thigh_R: 'pelvis',
  shin_R: 'thigh_R',
  foot_R: 'shin_R',
};

export interface HumanoidSpec {
  /** Overall scale (1 = 1.75 m). */
  scale: number;
  /** Width multiplier of torso and limbs. */
  bulk?: number;
  /** Forward lean of the upper body in metres at the head (troll). */
  hunch?: number;
  /** Arm length multiplier. */
  arm?: number;
  skin: number;
  tunic: number;
  pants: number;
  boots: number;
  /** Material of the tunic: team colour or fixed cloth. */
  tunicMat?: MatName;
  /** Armour plate colour on chest/shoulders, if any. */
  plate?: number;
}

export type Joints = Record<Bone, Vector3>;

export function joints(s: HumanoidSpec): Joints {
  const k = s.scale;
  const h = (s.hunch ?? 0) * k;
  const a = s.arm ?? 1;
  const w = 0.22 * (s.bulk ?? 1);
  const v = (x: number, y: number, z = 0): Vector3 => new Vector3(x * k, y * k, z * k);
  const armDrop = (d: number): number => 1.4 - d * a;
  return {
    pelvis: v(0, 0.95),
    spine: v(0, 1.02, h * 0.1),
    chest: v(0, 1.2, h * 0.3),
    neck: v(0, 1.45, h * 0.7),
    head: v(0, 1.52, h * 0.85),
    upperArm_L: v(w, 1.4, h * 0.6),
    forearm_L: v(w + 0.02, armDrop(0.28), h * 0.62),
    hand_L: v(w + 0.04, armDrop(0.55), h * 0.64),
    upperArm_R: v(-w, 1.4, h * 0.6),
    forearm_R: v(-w - 0.02, armDrop(0.28), h * 0.62),
    hand_R: v(-w - 0.04, armDrop(0.55), h * 0.64),
    thigh_L: v(0.1 * (s.bulk ?? 1), 0.95),
    shin_L: v(0.1 * (s.bulk ?? 1), 0.52, 0.01),
    foot_L: v(0.1 * (s.bulk ?? 1), 0.09),
    thigh_R: v(-0.1 * (s.bulk ?? 1), 0.95),
    shin_R: v(-0.1 * (s.bulk ?? 1), 0.52, 0.01),
    foot_R: v(-0.1 * (s.bulk ?? 1), 0.09),
  };
}

/** Tapered limb between two model-space points (+Y of the frustum points a → b). */
export function limb(a: Vector3, b: Vector3, rA: number, rB: number, color: number, seg = 8): Geo {
  const len = a.distanceTo(b);
  const g = cyl(rB, rA, len, color, seg);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return g.clone().applyMatrix4(new Matrix4().compose(a, q, new Vector3(1, 1, 1)));
}

export interface Humanoid {
  b: ModelBuilder;
  J: Joints;
  spec: HumanoidSpec;
  /** Adds a part bound to a bone. */
  add(mat: MatName, geo: Geo | Geo[], bone: Bone): void;
  /** Position helper: joint + offset in metres (not scaled). */
  p(bone: Bone, dx?: number, dy?: number, dz?: number): Vector3;
  finish(variant?: ClipVariant): { group: Group; clips: AnimationClip[] };
}

export type ClipVariant = 'default' | 'heavy' | 'caster' | 'archer' | 'rogue';

export function humanoid(name: string, spec: HumanoidSpec): Humanoid {
  const J = joints(spec);
  const b = new ModelBuilder(name);
  for (const bone of BONES) {
    const par = PARENT[bone];
    const j = J[bone];
    b.node(bone, par ?? 'root', [j.x, j.y, j.z]);
  }
  const k = spec.scale;
  const bulk = spec.bulk ?? 1;
  const add = (mat: MatName, geo: Geo | Geo[], bone: Bone): void => void b.add(mat, geo, bone);
  const p = (bone: Bone, dx = 0, dy = 0, dz = 0): Vector3 =>
    J[bone].clone().add(new Vector3(dx * k, dy * k, dz * k));

  // Torso.
  add('body', bevelBox(0.34 * bulk * k, 0.16 * k, 0.2 * bulk * k, 0.03 * k, spec.pants), 'pelvis');
  add('team_trim', at(box(0.36 * bulk * k, 0.05 * k, 0.22 * bulk * k, 0xffffff), 0, 1.0 * k, 0), 'pelvis');
  add(
    spec.tunicMat ?? 'team_primary',
    limb(J.spine.clone().setY(J.spine.y - 0.04 * k), J.chest.clone().setY(J.chest.y + 0.04 * k), 0.15 * bulk * k, 0.17 * bulk * k, 0xffffff, 8),
    'spine',
  );
  add(
    'body',
    at(bevelBox(0.38 * bulk * k, 0.3 * k, 0.22 * bulk * k, 0.04 * k, spec.tunic), 0, J.chest.y, J.chest.z),
    'chest',
  );
  if (spec.plate !== undefined)
    add('metal', at(bevelBox(0.4 * bulk * k, 0.28 * k, 0.24 * bulk * k, 0.04 * k, spec.plate), 0, J.chest.y + 0.01 * k, J.chest.z + 0.01 * k), 'chest');
  // Neck and head (skin ball; headgear added by gear).
  add('body', limb(J.neck, J.head.clone().setY(J.head.y + 0.04 * k), 0.045 * k, 0.04 * k, spec.skin, 6), 'neck');
  add('body', at(ball(0.105 * k, spec.skin, 8), J.head.x, J.head.y + 0.14 * k, J.head.z + 0.01 * k), 'head');
  // Arms and legs.
  for (const s of ['L', 'R'] as const) {
    const ua = J[`upperArm_${s}`];
    const fa = J[`forearm_${s}`];
    const ha = J[`hand_${s}`];
    add('body', limb(ua, fa, 0.05 * bulk * k, 0.042 * bulk * k, spec.tunic, 7), `upperArm_${s}`);
    add('body', limb(fa, ha, 0.042 * bulk * k, 0.036 * bulk * k, spec.tunic, 7), `forearm_${s}`);
    add('body', at(ball(0.045 * k, spec.skin, 6), ha.x, ha.y - 0.02 * k, ha.z), `hand_${s}`);
    add('body', at(ball(0.058 * bulk * k, spec.plate ?? spec.tunic, 6), ua.x, ua.y + 0.01 * k, ua.z), `upperArm_${s}`);
    const th = J[`thigh_${s}`];
    const sh = J[`shin_${s}`];
    const ft = J[`foot_${s}`];
    add('body', limb(th, sh, 0.075 * bulk * k, 0.055 * bulk * k, spec.pants, 7), `thigh_${s}`);
    add('body', limb(sh, ft, 0.055 * bulk * k, 0.045 * bulk * k, spec.boots, 7), `shin_${s}`);
    add('body', at(box(0.1 * bulk * k, 0.08 * k, 0.2 * k, spec.boots), ft.x, 0.0, ft.z + 0.04 * k), `foot_${s}`);
  }
  // Tabard in the team colour on chest front.
  add('team_primary', at(box(0.2 * bulk * k, 0.4 * k, 0.015 * k, 0xffffff, 0), 0, (J.chest.y - 0.16 * k) , J.chest.z + 0.115 * bulk * k), 'chest');

  return {
    b,
    J,
    spec,
    add,
    p,
    finish(variant: ClipVariant = 'default') {
      const { group, skeleton } = b.buildSkinned();
      return { group, clips: makeClips(skeleton.bones, J, variant, spec.scale) };
    },
  };
}

