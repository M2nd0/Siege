/**
 * Ragdolls (TECH_PLAN §11.8, P13-3): a humanoid_v1 skinned model is swapped to 11 Rapier bodies
 * (pelvis, spine, head, 2× upper arm, forearm, thigh, shin) joined by spherical / revolute
 * joints. Bodies start in the animation pose with the unit's velocity plus the death impulse;
 * every frame the driven bones take the body rotations. Lifecycle: bodies are removed after
 * `ragdollSleepAfter` (the pose is frozen), the corpse sinks after `ragdollSinkAfter`, and is
 * removed after `ragdollRemoveAfter`; beyond the cap the oldest goes at once.
 */
import { boneMapFor } from '../assets/boneMap';
import { Quaternion, Vector3, type Bone, type Object3D } from 'three';
import { PHYSICS } from '@siege/shared';
import { GROUP_BODY, type PhysicsWorld } from './physics';

/** Body roles and the bone that starts / ends each segment. */
export interface BodySpec {
  role: string;
  bone: string;
  /** Child bone at the far end of the segment (null = extend `tail` metres along +Y). */
  end: string | null;
  tail?: number;
  parent: string | null;
  /** Revolute hinge (knee/elbow): flex range (rad) about the character's right axis. */
  hinge?: [number, number];
}

export const BODY_SPECS: readonly BodySpec[] = [
  { role: 'pelvis', bone: 'pelvis', end: 'spine', parent: null },
  { role: 'spine', bone: 'spine', end: 'neck', parent: 'pelvis' },
  { role: 'head', bone: 'head', end: null, tail: 0.22, parent: 'spine' },
  { role: 'upperArm_L', bone: 'upperArm_L', end: 'forearm_L', parent: 'spine' },
  { role: 'forearm_L', bone: 'forearm_L', end: 'hand_L', parent: 'upperArm_L', hinge: [-2.4, 0] },
  { role: 'upperArm_R', bone: 'upperArm_R', end: 'forearm_R', parent: 'spine' },
  { role: 'forearm_R', bone: 'forearm_R', end: 'hand_R', parent: 'upperArm_R', hinge: [-2.4, 0] },
  { role: 'thigh_L', bone: 'thigh_L', end: 'shin_L', parent: 'pelvis' },
  { role: 'shin_L', bone: 'shin_L', end: 'foot_L', parent: 'thigh_L', hinge: [0, 2.4] },
  { role: 'thigh_R', bone: 'thigh_R', end: 'shin_R', parent: 'pelvis' },
  { role: 'shin_R', bone: 'shin_R', end: 'foot_R', parent: 'thigh_R', hinge: [0, 2.4] },
];

export interface RagdollInput {
  /** Object that owns the skinned model (positioned / rotated by the entity renderer). */
  obj: Object3D;
  /** Skinned model root that holds the bones. */
  model: Object3D;
  /** Unit velocity (m/s) inherited by every body. */
  vel: { x: number; y: number; z: number };
  /** Death impulse from the sim event (m/s units, already scaled by the caller if needed). */
  impulse: { x: number; y: number; z: number };
  /** Facing of the unit (rad), for the hinge axis. */
  yaw: number;
}

interface Part {
  bone: Bone;
  body: ReturnType<PhysicsWorld['world']['createRigidBody']>;
  /** bone world quaternion at creation = body quaternion · off (body starts at identity). */
  qBone0: Quaternion;
  /** body-local offset from the body centre to the bone origin. */
  offLocal: Vector3;
  isRoot: boolean;
}

const _v = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();

export class Ragdoll {
  age = 0;
  /** Bodies exist while `alive`; afterwards the final pose is kept. */
  alive = true;
  private parts: Part[] = [];
  private readonly joints: unknown[] = [];

  constructor(
    private readonly phys: PhysicsWorld,
    private readonly input: RagdollInput,
  ) {
    const R = phys.R;
    const w = phys.world;
    input.obj.updateMatrixWorld(true);
    const bones = new Map<string, Bone>();
    input.model.traverse((o) => {
      if ((o as Bone).isBone) bones.set(o.name, o as Bone);
    });
    const map = boneMapFor(input.model) as Record<string, string>;
    const wp = (b: Bone): Vector3 => b.getWorldPosition(new Vector3());
    const byRole = new Map<string, Part>();
    const centers = new Map<string, Vector3>();
    // Hinge axis: the character's right (local +X rotated by yaw).
    const axis = { x: Math.cos(input.yaw), y: 0, z: -Math.sin(input.yaw) };
    // The impulse lands on the torso; limbs get a share through the joints.
    const imp = input.impulse;
    for (const s of BODY_SPECS) {
      const bone = bones.get(map[s.bone] ?? s.bone);
      if (!bone) continue;
      const a = wp(bone);
      const endBone = s.end ? bones.get(map[s.end] ?? s.end) : undefined;
      const b = endBone ? wp(endBone) : a.clone().add(new Vector3(0, s.tail ?? 0.2, 0));
      const dir = b.clone().sub(a);
      const len = Math.max(0.06, dir.length());
      const center = a.clone().add(b).multiplyScalar(0.5);
      centers.set(s.role, center);
      const body = w.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(center.x, center.y, center.z)
          .setLinvel(input.vel.x, input.vel.y, input.vel.z)
          .setLinearDamping(0.25)
          .setAngularDamping(1.6)
          .setCcdEnabled(false),
      );
      const radius = Math.min(0.13, Math.max(0.045, len * 0.28));
      const half = Math.max(0.01, len / 2 - radius);
      // Capsule axis (Y) rotated onto the segment direction.
      const rot = new Quaternion().setFromUnitVectors(
        new Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      w.createCollider(
        R.ColliderDesc.capsule(half, radius)
          .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
          .setDensity(s.role === 'spine' || s.role === 'pelvis' ? 1.4 : 1)
          .setFriction(0.9)
          .setRestitution(0.1)
          .setCollisionGroups(GROUP_BODY),
        body,
      );
      const qBone0 = bone.getWorldQuaternion(new Quaternion());
      const part: Part = {
        bone,
        body,
        qBone0,
        offLocal: a.clone().sub(center),
        isRoot: s.parent === null,
      };
      this.parts.push(part);
      byRole.set(s.role, part);
    }
    // Joints at the bone origin of the child body.
    for (const s of BODY_SPECS) {
      if (!s.parent) continue;
      const child = byRole.get(s.role);
      const parent = byRole.get(s.parent);
      if (!child || !parent) continue;
      const jp = wp(child.bone);
      const pc = centers.get(s.parent)!;
      const cc = centers.get(s.role)!;
      const pa = { x: jp.x - pc.x, y: jp.y - pc.y, z: jp.z - pc.z };
      const ca = { x: jp.x - cc.x, y: jp.y - cc.y, z: jp.z - cc.z };
      const data = s.hinge ? R.JointData.revolute(pa, ca, axis) : R.JointData.spherical(pa, ca);
      const joint = w.createImpulseJoint(data, parent.body, child.body, true);
      if (s.hinge)
        (joint as unknown as { setLimits(a: number, b: number): void }).setLimits(
          s.hinge[0],
          s.hinge[1],
        );
      this.joints.push(joint);
    }
    // Death impulse on the torso and head, the rest follows through the joints.
    const spine = byRole.get('spine');
    const head = byRole.get('head');
    const pelvis = byRole.get('pelvis');
    const mag = Math.hypot(imp.x, imp.y, imp.z);
    if (mag > 1e-4) {
      const k = Math.min(1, PHYSICS.impulseMax / (mag * PHYSICS.impulseScale));
      const v = {
        x: imp.x * k * PHYSICS.impulseScale,
        y: imp.y * k * PHYSICS.impulseScale,
        z: imp.z * k * PHYSICS.impulseScale,
      };
      for (const p of [spine, head, pelvis]) {
        if (!p) continue;
        const m = p.body.mass();
        p.body.applyImpulse({ x: v.x * m, y: v.y * m, z: v.z * m }, true);
      }
    }
  }

  get bodyCount(): number {
    return this.parts.length;
  }

  /** Adds a late death impulse (the event can arrive after the entity left the snapshot). */
  addImpulse(i: { x: number; y: number; z: number }): void {
    if (!this.alive) return;
    const k = PHYSICS.impulseScale;
    for (const p of this.parts.slice(0, 3)) {
      const m = p.body.mass();
      p.body.applyImpulse({ x: i.x * k * m, y: i.y * k * m, z: i.z * k * m }, true);
    }
  }

  /** Copies the body rotations onto the bones. Returns false once the ragdoll is finished. */
  update(dt: number): boolean {
    this.age += dt;
    if (this.alive) {
      this.pose();
      if (this.age >= PHYSICS.ragdollSleepAfter) this.freeze();
    }
    if (this.age >= PHYSICS.ragdollSinkAfter) {
      this.input.obj.position.y -= PHYSICS.ragdollSinkSpeed * dt;
    }
    return this.age < PHYSICS.ragdollRemoveAfter;
  }

  private pose(): void {
    for (const p of this.parts) {
      const t = p.body.translation();
      const r = p.body.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      // World rotation of the bone = body rotation · rest orientation.
      _q2.copy(_q).multiply(p.qBone0);
      const parent = p.bone.parent;
      if (parent) {
        parent.updateWorldMatrix(true, false);
        const pq = parent.getWorldQuaternion(new Quaternion());
        p.bone.quaternion.copy(pq.invert().multiply(_q2));
        if (p.isRoot) {
          // Bone origin = body centre + rotated offset.
          _v.copy(p.offLocal)
            .applyQuaternion(_q)
            .add(new Vector3(t.x, t.y, t.z));
          p.bone.position.copy(parent.worldToLocal(_v));
        }
      }
      p.bone.updateMatrixWorld(true);
    }
  }

  /** Stops the simulation of this ragdoll; the pose stays. */
  freeze(): void {
    if (!this.alive) return;
    this.alive = false;
    const w = this.phys.world;
    for (const p of this.parts) w.removeRigidBody(p.body);
    this.parts = [];
    this.joints.length = 0;
  }

  dispose(): void {
    this.freeze();
    this.input.obj.removeFromParent();
  }
}

/** Ragdolls of one match, capped per graphics level (P13-3). */
export class RagdollManager {
  private list: Ragdoll[] = [];
  /** Death impulses that arrived before the ragdoll existed (entity id → impulse, time). */
  private pending = new Map<number, { i: { x: number; y: number; z: number }; t: number }>();
  private byEntity = new Map<number, Ragdoll>();
  constructor(
    private readonly phys: PhysicsWorld,
    public cap: number,
  ) {}

  get count(): number {
    return this.list.length;
  }

  get liveBodies(): number {
    return this.list.reduce((n, r) => n + (r.alive ? r.bodyCount : 0), 0);
  }

  /** Impulse of a death event; applied now if the ragdoll exists, else when it appears. */
  onDeath(id: number, impulse: { x: number; y: number; z: number }, now: number): void {
    const r = this.byEntity.get(id);
    if (r && r.age < 0.5) r.addImpulse(impulse);
    else this.pending.set(id, { i: impulse, t: now });
  }

  /** Impulse waiting for `id` (consumed), if any arrived in the last second. */
  takePending(id: number, now: number): { x: number; y: number; z: number } | null {
    const p = this.pending.get(id);
    this.pending.delete(id);
    return p && now - p.t < 1000 ? p.i : null;
  }

  spawn(entityId: number, input: RagdollInput): Ragdoll {
    const r = new Ragdoll(this.phys, input);
    this.list.push(r);
    this.byEntity.set(entityId, r);
    while (this.list.length > this.cap) this.remove(this.list[0]!);
    return r;
  }

  private remove(r: Ragdoll): void {
    r.dispose();
    this.list = this.list.filter((x) => x !== r);
    for (const [id, x] of this.byEntity) if (x === r) this.byEntity.delete(id);
  }

  update(dt: number, now: number): void {
    for (const r of [...this.list]) if (!r.update(dt)) this.remove(r);
    for (const [id, p] of this.pending) if (now - p.t > 1000) this.pending.delete(id);
  }

  dispose(): void {
    for (const r of [...this.list]) this.remove(r);
  }
}
