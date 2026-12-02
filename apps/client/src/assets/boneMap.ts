/**
 * Per-rig bone maps: humanoid_v1 roles (used by the ragdoll and the hit stagger) → bone names
 * of each rig. `humanoid_v1` is the generated skeleton; `kaykit` is the KayKit Rig_Medium /
 * Rig_Large skeleton (names with '.' replaced by '_' at build time).
 */
import type { Object3D } from 'three';

export type BoneRole =
  | 'pelvis'
  | 'spine'
  | 'neck'
  | 'head'
  | 'upperArm_L'
  | 'forearm_L'
  | 'hand_L'
  | 'upperArm_R'
  | 'forearm_R'
  | 'hand_R'
  | 'thigh_L'
  | 'shin_L'
  | 'foot_L'
  | 'thigh_R'
  | 'shin_R'
  | 'foot_R';

export type BoneMap = Record<BoneRole, string>;

const IDENTITY = Object.fromEntries(
  [
    'pelvis',
    'spine',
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
  ].map((r) => [r, r]),
) as BoneMap;

export const BONE_MAPS: Record<string, BoneMap> = {
  humanoid_v1: IDENTITY,
  kaykit: {
    pelvis: 'hips',
    spine: 'spine',
    neck: 'head',
    head: 'head',
    upperArm_L: 'upperarm_l',
    forearm_L: 'lowerarm_l',
    hand_L: 'wrist_l',
    upperArm_R: 'upperarm_r',
    forearm_R: 'lowerarm_r',
    hand_R: 'wrist_r',
    thigh_L: 'upperleg_l',
    shin_L: 'lowerleg_l',
    foot_L: 'foot_l',
    thigh_R: 'upperleg_r',
    shin_R: 'lowerleg_r',
    foot_R: 'foot_r',
  },
};

/** The bone map of a skinned model, detected from its bone names. */
export function boneMapFor(model: Object3D): BoneMap {
  return model.getObjectByName('upperarm_l') ? BONE_MAPS.kaykit! : BONE_MAPS.humanoid_v1!;
}
