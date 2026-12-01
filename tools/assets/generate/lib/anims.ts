/**
 * Code-authored keyframe clips for `humanoid_v1` (TECH_PLAN §14.3): idle, walk, run,
 * attack_melee, attack_ranged, cast, block, hit, climb, carry, death_fallback.
 * Looping clips sample a periodic function with the last key equal to the first.
 * Euler convention (XYZ): +X rotation swings a hanging limb BACKWARD, so `fwd(a)` is -a;
 * +Z rotation moves a left-side limb outward, -Z a right-side one.
 */
import {
  AnimationClip,
  Euler,
  Quaternion,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
  type Bone,
  type KeyframeTrack,
} from 'three';
import type { Bone as BoneName, ClipVariant, Joints } from './humanoid';

type Rot = [number, number, number];
type Pose = Partial<Record<BoneName, Rot>> & { dy?: number; dz?: number };

const fwd = (a: number): Rot => [-a, 0, 0];
const TAU = Math.PI * 2;
const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
/** Piecewise-linear value through (time, value) keys, eased. */
function curve(t: number, keys: [number, number][]): number {
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i]!;
    const [t0, v0] = keys[i - 1]!;
    if (t <= t1) return v0 + (v1 - v0) * smooth(clamp01((t - t0) / (t1 - t0)));
  }
  return keys[keys.length - 1]![1];
}
const add3 = (a: Rot | undefined, b: Rot): Rot => [(a?.[0] ?? 0) + b[0], (a?.[1] ?? 0) + b[1], (a?.[2] ?? 0) + b[2]];
function mix(p: Pose, bone: BoneName, r: Rot): void {
  p[bone] = add3(p[bone], r);
}

const E = new Euler();
const Q = new Quaternion();

function clip(
  name: string,
  duration: number,
  frames: number,
  loop: boolean,
  J: Joints,
  fn: (t: number) => Pose,
): AnimationClip {
  const times: number[] = [];
  const poses: Pose[] = [];
  for (let i = 0; i <= frames; i++) {
    times.push((i / frames) * duration);
    poses.push(fn(loop && i === frames ? 0 : i / frames));
  }
  const used = new Set<BoneName>();
  for (const p of poses) for (const k of Object.keys(p)) if (k !== 'dy' && k !== 'dz') used.add(k as BoneName);
  const tracks: KeyframeTrack[] = [];
  for (const bone of used) {
    const vals: number[] = [];
    for (const p of poses) {
      const r = p[bone] ?? [0, 0, 0];
      Q.setFromEuler(E.set(r[0], r[1], r[2], 'XYZ'));
      vals.push(Q.x, Q.y, Q.z, Q.w);
    }
    tracks.push(new QuaternionKeyframeTrack(`${bone}.quaternion`, times, vals));
  }
  const pel = J.pelvis;
  const pv: number[] = [];
  for (const p of poses) pv.push(pel.x, pel.y + (p.dy ?? 0), pel.z + (p.dz ?? 0));
  tracks.push(new VectorKeyframeTrack('pelvis.position', times, pv));
  return new AnimationClip(name, duration, tracks);
}

export function makeClips(_bones: Bone[], J: Joints, variant: ClipVariant, scale: number): AnimationClip[] {
  const k = scale;
  const out: AnimationClip[] = [];

  out.push(
    clip('idle', 2, 16, true, J, (t) => {
      const s = Math.sin(t * TAU);
      const p: Pose = { dy: 0.008 * k * s };
      mix(p, 'chest', [0.02 * s, 0, 0]);
      mix(p, 'head', [-0.015 * s, 0, 0]);
      mix(p, 'upperArm_L', [0.03 * s, 0, 0.1]);
      mix(p, 'upperArm_R', [0.03 * s, 0, -0.1]);
      mix(p, 'forearm_L', fwd(0.15));
      mix(p, 'forearm_R', fwd(0.15));
      return p;
    }),
  );

  const gait = (amp: number, lean: number, elbow: number, bob: number) => (t: number): Pose => {
    const a = t * TAU;
    const s = Math.sin(a);
    const p: Pose = { dy: -Math.abs(Math.cos(a)) * bob * k + bob * k };
    mix(p, 'thigh_L', fwd(amp * s));
    mix(p, 'thigh_R', fwd(-amp * s));
    mix(p, 'shin_L', [amp * 1.1 * Math.max(0, Math.cos(a)), 0, 0]);
    mix(p, 'shin_R', [amp * 1.1 * Math.max(0, -Math.cos(a)), 0, 0]);
    mix(p, 'foot_L', [0.2 * Math.max(0, -Math.cos(a)) * amp, 0, 0]);
    mix(p, 'upperArm_L', [amp * 0.8 * s, 0, 0.08]);
    mix(p, 'upperArm_R', [-amp * 0.8 * s, 0, -0.08]);
    mix(p, 'forearm_L', fwd(elbow));
    mix(p, 'forearm_R', fwd(elbow));
    mix(p, 'spine', [-lean, 0.12 * s * amp, 0]);
    mix(p, 'chest', [0, -0.1 * s * amp, 0]);
    mix(p, 'head', [lean * 0.7, 0, 0]);
    return p;
  };
  out.push(clip('walk', 1, 16, true, J, gait(0.5, 0.03, 0.25, 0.03)));
  out.push(clip('run', 0.6, 12, true, J, gait(0.95, 0.22, 1.3, 0.06)));

  // One-handed (or two-handed when heavy) melee slash.
  const heavy = variant === 'heavy';
  out.push(
    clip('attack_melee', heavy ? 0.9 : 0.7, 14, false, J, (t) => {
      const wind = curve(t, [[0, 0], [0.35, 1], [0.5, 1], [0.62, -0.2], [1, 0]]);
      const p: Pose = {};
      const up = heavy ? 2.6 : 1.5;
      mix(p, 'upperArm_R', [(-up * wind) + (heavy ? 0 : 0.3 * (1 - wind)), 0, -0.2 - 0.3 * Math.max(0, wind)]);
      mix(p, 'forearm_R', fwd(0.6 + 0.5 * wind));
      if (heavy) {
        mix(p, 'upperArm_L', [-2.2 * wind, 0, 0.3 * wind]);
        mix(p, 'forearm_L', fwd(0.6 + 0.4 * wind));
      }
      mix(p, 'chest', [0.2 * wind - 0.15 * Math.max(0, -wind), 0.35 * (1 - wind) * Math.max(0, wind) - 0.2 * wind, 0]);
      mix(p, 'spine', [0.1 * Math.max(0, -wind), 0.1 * wind, 0]);
      mix(p, 'thigh_L', fwd(0.35 * Math.max(0, wind)));
      mix(p, 'thigh_R', fwd(-0.25 * Math.max(0, wind)));
      p.dy = -0.04 * k * Math.abs(wind);
      return p;
    }),
  );

  out.push(
    clip('attack_ranged', 0.9, 16, false, J, (t) => {
      const draw = curve(t, [[0, 0], [0.3, 1], [0.65, 1], [0.7, 0], [1, 0]]);
      const aim = curve(t, [[0, 0], [0.25, 1], [0.85, 1], [1, 0]]);
      const p: Pose = {};
      mix(p, 'upperArm_L', [-1.45 * aim, -0.1 * aim, 0.1]);
      mix(p, 'forearm_L', fwd(0.1 * aim));
      mix(p, 'upperArm_R', [-1.3 * aim, 0.5 * aim, -0.1]);
      mix(p, 'forearm_R', fwd((0.2 + 1.6 * draw) * aim));
      mix(p, 'chest', [0, -0.3 * aim, 0]);
      mix(p, 'head', [0, 0.3 * aim, 0]);
      mix(p, 'thigh_L', fwd(0.15 * aim));
      mix(p, 'thigh_R', fwd(-0.15 * aim));
      return p;
    }),
  );

  out.push(
    clip('cast', 1.1, 16, false, J, (t) => {
      const raise = curve(t, [[0, 0], [0.35, 1], [0.6, 1], [0.75, -0.4], [1, 0]]);
      const p: Pose = {};
      mix(p, 'upperArm_L', [-2.4 * raise, 0, 0.35 * Math.max(0, raise)]);
      mix(p, 'upperArm_R', [-2.4 * raise, 0, -0.35 * Math.max(0, raise)]);
      mix(p, 'forearm_L', fwd(0.5 * Math.max(0, raise)));
      mix(p, 'forearm_R', fwd(0.5 * Math.max(0, raise)));
      mix(p, 'chest', [-0.2 * raise, 0, 0]);
      mix(p, 'head', [-0.25 * raise, 0, 0]);
      p.dy = 0.02 * k * Math.max(0, raise);
      return p;
    }),
  );

  out.push(
    clip('block', 0.4, 8, false, J, (t) => {
      const up = smooth(clamp01(t * 2.5));
      const p: Pose = {};
      mix(p, 'upperArm_L', [-1.2 * up, -0.4 * up, 0.5 * up]);
      mix(p, 'forearm_L', fwd(1.6 * up));
      mix(p, 'upperArm_R', [-0.4 * up, 0, -0.2 * up]);
      mix(p, 'forearm_R', fwd(0.6 * up));
      mix(p, 'chest', [0.1 * up, 0.2 * up, 0]);
      mix(p, 'thigh_L', fwd(0.25 * up));
      mix(p, 'thigh_R', fwd(-0.2 * up));
      mix(p, 'shin_L', [0.2 * up, 0, 0]);
      p.dy = -0.05 * k * up;
      return p;
    }),
  );

  out.push(
    clip('hit', 0.35, 8, false, J, (t) => {
      const h = Math.sin(clamp01(t) * Math.PI);
      const p: Pose = {};
      mix(p, 'spine', [0.25 * h, 0, 0]);
      mix(p, 'chest', [0.2 * h, 0.1 * h, 0]);
      mix(p, 'head', [0.3 * h, 0, 0]);
      mix(p, 'upperArm_L', [0.5 * h, 0, 0.3 * h]);
      mix(p, 'upperArm_R', [0.5 * h, 0, -0.3 * h]);
      p.dz = -0.03 * k * h;
      return p;
    }),
  );

  out.push(
    clip('climb', 0.8, 16, true, J, (t) => {
      const a = t * TAU;
      const s = Math.sin(a);
      const p: Pose = { dy: 0.04 * k * Math.sin(2 * a) };
      mix(p, 'upperArm_L', [-2.4 + 0.5 * s, 0, 0.25]);
      mix(p, 'upperArm_R', [-2.4 - 0.5 * s, 0, -0.25]);
      mix(p, 'forearm_L', fwd(0.5 - 0.3 * s));
      mix(p, 'forearm_R', fwd(0.5 + 0.3 * s));
      mix(p, 'thigh_L', fwd(0.9 + 0.5 * s));
      mix(p, 'thigh_R', fwd(0.9 - 0.5 * s));
      mix(p, 'shin_L', [1.0 - 0.5 * s, 0, 0]);
      mix(p, 'shin_R', [1.0 + 0.5 * s, 0, 0]);
      mix(p, 'spine', [-0.12, 0.1 * s, 0]);
      return p;
    }),
  );

  out.push(
    clip('carry', 1, 16, true, J, (t) => {
      const p = gait(0.45, 0.02, 0.3, 0.025)(t);
      p.upperArm_L = [-1.2, 0, 0.2];
      p.upperArm_R = [-1.2, 0, -0.2];
      p.forearm_L = fwd(0.7);
      p.forearm_R = fwd(0.7);
      return p;
    }),
  );

  out.push(
    clip('death_fallback', 1.3, 20, false, J, (t) => {
      const fall = curve(t, [[0, 0], [0.55, 1], [0.7, 0.93], [1, 1]]);
      const p: Pose = {};
      mix(p, 'pelvis', [-1.5 * fall, 0, 0]);
      mix(p, 'spine', [0.1 * fall, 0, 0]);
      mix(p, 'head', [0.5 * fall, 0.3 * fall, 0]);
      mix(p, 'upperArm_L', [-0.8 * fall, 0, 1.2 * fall]);
      mix(p, 'upperArm_R', [-0.5 * fall, 0, -1.2 * fall]);
      mix(p, 'forearm_L', fwd(0.5 * fall));
      mix(p, 'thigh_L', fwd(0.3 * fall));
      mix(p, 'thigh_R', fwd(-0.2 * fall));
      mix(p, 'shin_L', [0.4 * fall, 0, 0]);
      p.dy = -0.8 * k * fall;
      p.dz = -0.35 * k * fall;
      return p;
    }),
  );

  void variant;
  return out;
}
