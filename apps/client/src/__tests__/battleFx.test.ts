import { beforeAll, describe, expect, it } from 'vitest';
import { Bone, Group, Scene, type Object3D } from 'three';
import { GFX, PHYSICS } from '@siege/shared';
import { PhysicsWorld, initPhysics, stepsFor, type Rapier } from '../fx/physics';
import { BODY_SPECS, RagdollManager } from '../fx/ragdoll';
import { Debris } from '../fx/debris';
import { Particles } from '../fx/particles';

/** humanoid_v1 bone names (tools/assets/generate/lib/humanoid.ts). */
const BONES = [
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

let R: Rapier;
beforeAll(async () => {
  R = await initPhysics();
});

/** A standing skeleton with the humanoid_v1 bone names (hierarchy as in the generator). */
function skeleton(): { obj: Object3D; model: Object3D } {
  const J: Record<string, [string | null, number, number, number]> = {
    pelvis: [null, 0, 0.95, 0],
    spine: ['pelvis', 0, 0.1, 0],
    chest: ['spine', 0, 0.25, 0],
    neck: ['chest', 0, 0.25, 0],
    head: ['neck', 0, 0.1, 0],
    upperArm_L: ['chest', -0.25, 0.2, 0],
    forearm_L: ['upperArm_L', 0, -0.3, 0],
    hand_L: ['forearm_L', 0, -0.3, 0],
    upperArm_R: ['chest', 0.25, 0.2, 0],
    forearm_R: ['upperArm_R', 0, -0.3, 0],
    hand_R: ['forearm_R', 0, -0.3, 0],
    thigh_L: ['pelvis', -0.1, -0.05, 0],
    shin_L: ['thigh_L', 0, -0.45, 0],
    foot_L: ['shin_L', 0, -0.45, 0],
    thigh_R: ['pelvis', 0.1, -0.05, 0],
    shin_R: ['thigh_R', 0, -0.45, 0],
    foot_R: ['shin_R', 0, -0.45, 0],
  };
  const bones = new Map<string, Bone>();
  const model = new Group();
  const obj = new Group();
  obj.add(model);
  for (const n of BONES) {
    const b = new Bone();
    b.name = n;
    const [par, x, y, z] = J[n]!;
    b.position.set(x, y, z);
    bones.set(n, b);
    (par ? bones.get(par)! : model).add(b);
  }
  return { obj, model };
}

describe('physics step (P13-1)', () => {
  it('runs fixed 60 Hz steps decoupled from the frame time', () => {
    expect(stepsFor(0, 1 / 60).steps).toBe(1);
    expect(stepsFor(0, 1 / 30).steps).toBe(2);
    const r = stepsFor(0, 0.025);
    expect(r.steps).toBe(1);
    expect(r.acc).toBeCloseTo(0.025 - 1 / 60, 6);
    // A long hitch never runs more than the cap per frame.
    expect(stepsFor(0, 1).steps).toBe(PHYSICS.maxStepsPerFrame);
  });

  it('steps the world and counts steps', () => {
    const w = new PhysicsWorld(R, null);
    w.update(0.1);
    expect(w.steps).toBeGreaterThanOrEqual(PHYSICS.maxStepsPerFrame - 1);
    w.dispose();
  });
});

describe('ragdolls (P13-3)', () => {
  it('has 11 bodies and falls to the ground', () => {
    expect(BODY_SPECS).toHaveLength(11);
    const w = new PhysicsWorld(R, null);
    const m = new RagdollManager(w, 5);
    const { obj, model } = skeleton();
    new Scene().add(obj);
    const rd = m.spawn(1, {
      obj,
      model,
      vel: { x: 0, y: 0, z: 0 },
      impulse: { x: 4, y: 2, z: 0 },
      yaw: 0,
    });
    expect(rd.bodyCount).toBe(11);
    const pelvis = model.getObjectByName('pelvis')!;
    const y0 = pelvis.getWorldPosition(pelvis.position.clone()).y;
    for (let i = 0; i < 90; i++) {
      w.update(1 / 60);
      m.update(1 / 60, i * 16);
    }
    const y1 = pelvis.getWorldPosition(pelvis.position.clone()).y;
    expect(y1).toBeLessThan(y0 - 0.3);
    expect(Number.isFinite(y1)).toBe(true);
    m.dispose();
    w.dispose();
  });

  it('respects the cap, sleeps, sinks and is removed', () => {
    const w = new PhysicsWorld(R, null);
    const m = new RagdollManager(w, GFX.low.ragdollCap);
    const made: Object3D[] = [];
    for (let i = 0; i < GFX.low.ragdollCap + 5; i++) {
      const { obj, model } = skeleton();
      new Scene().add(obj);
      made.push(obj);
      m.spawn(i, { obj, model, vel: { x: 0, y: 0, z: 0 }, impulse: { x: 0, y: 0, z: 0 }, yaw: 0 });
    }
    expect(m.count).toBe(GFX.low.ragdollCap);
    // The oldest were removed at once.
    expect(made[0]!.parent).toBeNull();
    expect(GFX.low.ragdollCap).toBeLessThan(GFX.medium.ragdollCap);
    expect(GFX.medium.ragdollCap).toBeLessThan(GFX.high.ragdollCap);
    const dt = 0.1;
    let t = 0;
    while (t < PHYSICS.ragdollSleepAfter + 0.2) {
      m.update(dt, t * 1000);
      t += dt;
    }
    expect(m.liveBodies).toBe(0);
    expect(m.count).toBe(GFX.low.ragdollCap);
    while (t < PHYSICS.ragdollRemoveAfter + 0.3) {
      m.update(dt, t * 1000);
      t += dt;
    }
    expect(m.count).toBe(0);
    w.dispose();
  });
});

describe('wall debris (P13-4)', () => {
  it('caps the body count, sleeps after 4 s and is removed after 20 s', () => {
    const w = new PhysicsWorld(R, null);
    const scene = new Scene();
    const d = new Debris(scene, w, 10);
    for (let i = 0; i < 15; i++)
      d.spawn({ x: i, y: 5, z: 0, dirX: 1, dirZ: 0, speed: 2, size: 0.5 });
    expect(d.count).toBe(10);
    let t = 0;
    while (t < PHYSICS.chunkSleepAfter + 0.2) {
      w.update(0.1);
      d.update(0.1);
      t += 0.1;
    }
    expect(d.liveBodies).toBe(0);
    while (t < PHYSICS.chunkRemoveAfter + 0.3) {
      d.update(0.1);
      t += 0.1;
    }
    expect(d.count).toBe(0);
    d.dispose();
    w.dispose();
  });
});

describe('particles', () => {
  it('recycles a fixed pool and expires particles', () => {
    const p = new Particles(new Scene(), 20);
    for (let i = 0; i < 100; i++) p.glow({ x: 0, y: 0, z: 0, life: 0.5, size: 1, color: 0xffffff });
    p.update(0.1);
    expect(p.alive).toBeLessThanOrEqual(10);
    p.update(1);
    expect(p.alive).toBe(0);
    p.dispose();
  });
});
