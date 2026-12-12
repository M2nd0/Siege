/**
 * Wall fracture debris (TECH_PLAN §11.8, P13-4): stone chunks as Rapier dynamic bodies drawn by
 * one `InstancedMesh`. Chunks sleep after `chunkSleepAfter`, are removed after
 * `chunkRemoveAfter` (shrinking out), and the pool is capped at `chunkCap` bodies.
 */
import {
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Scene,
} from 'three';
import { PHYSICS } from '@siege/shared';
import { GROUP_CHUNK, type PhysicsWorld } from './physics';

interface Chunk {
  body: ReturnType<PhysicsWorld['world']['createRigidBody']> | null;
  age: number;
  size: Vector3;
  // Final transform once the body is removed.
  pos: Vector3;
  quat: Quaternion;
}

export interface ChunkSpawn {
  x: number;
  y: number;
  z: number;
  /** Outward launch direction (unit, XZ) and speed (m/s). */
  dirX: number;
  dirZ: number;
  speed: number;
  size: number;
  color?: number;
}

const _m = new Matrix4();
const _s = new Vector3();

export class Debris {
  private readonly mesh: InstancedMesh;
  private chunks: Chunk[] = [];
  private readonly material = new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    flatShading: true,
  });
  private readonly geometry = new BoxGeometry(1, 1, 1);

  constructor(
    scene: Scene,
    private readonly phys: PhysicsWorld,
    private readonly cap: number = PHYSICS.chunkCap,
  ) {
    this.mesh = new InstancedMesh(this.geometry, this.material, cap);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'debris';
    // Allocate the per-instance colour buffer up front.
    this.mesh.setColorAt(0, new Color(0x8a8782));
    scene.add(this.mesh);
  }

  get count(): number {
    return this.chunks.length;
  }

  get liveBodies(): number {
    return this.chunks.reduce((n, c) => n + (c.body ? 1 : 0), 0);
  }

  spawn(s: ChunkSpawn): void {
    const R = this.phys.R;
    if (this.chunks.length >= this.cap) this.removeAt(0);
    const sz = new Vector3(
      s.size,
      s.size * (0.6 + Math.random() * 0.5),
      s.size * (0.7 + Math.random() * 0.4),
    );
    const body = this.phys.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(s.x, s.y, s.z)
        .setRotation(
          new Quaternion().setFromAxisAngle(
            new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
            Math.random() * 3,
          ),
        )
        .setLinvel(s.dirX * s.speed, 2 + Math.random() * 3, s.dirZ * s.speed)
        .setAngvel({
          x: (Math.random() - 0.5) * 8,
          y: (Math.random() - 0.5) * 8,
          z: (Math.random() - 0.5) * 8,
        })
        .setLinearDamping(0.1)
        .setAngularDamping(0.6),
    );
    this.phys.world.createCollider(
      R.ColliderDesc.cuboid(sz.x / 2, sz.y / 2, sz.z / 2)
        .setDensity(2)
        .setFriction(0.8)
        .setRestitution(0.2)
        .setCollisionGroups(GROUP_CHUNK),
      body,
    );
    const i = this.chunks.length;
    this.chunks.push({
      body,
      age: 0,
      size: sz,
      pos: new Vector3(s.x, s.y, s.z),
      quat: new Quaternion(),
    });
    const shade = 0.75 + Math.random() * 0.35;
    this.mesh.setColorAt(i, new Color(s.color ?? 0x8a8782).multiplyScalar(shade));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private removeAt(i: number): void {
    const c = this.chunks[i]!;
    if (c.body) this.phys.world.removeRigidBody(c.body);
    // Swap-remove, keeping instance colours aligned.
    const last = this.chunks.length - 1;
    if (i !== last && this.mesh.instanceColor) {
      const col = new Color();
      this.mesh.getColorAt(last, col);
      this.mesh.setColorAt(i, col);
      this.mesh.instanceColor.needsUpdate = true;
    }
    this.chunks[i] = this.chunks[last]!;
    this.chunks.pop();
  }

  update(dt: number): void {
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i]!;
      c.age += dt;
      if (c.age >= PHYSICS.chunkRemoveAfter) {
        this.removeAt(i);
        continue;
      }
      if (c.body && c.age >= PHYSICS.chunkSleepAfter) {
        const t = c.body.translation();
        const r = c.body.rotation();
        c.pos.set(t.x, t.y, t.z);
        c.quat.set(r.x, r.y, r.z, r.w);
        this.phys.world.removeRigidBody(c.body);
        c.body = null;
      } else if (c.body) {
        const t = c.body.translation();
        const r = c.body.rotation();
        c.pos.set(t.x, t.y, t.z);
        c.quat.set(r.x, r.y, r.z, r.w);
      }
    }
    this.mesh.count = this.chunks.length;
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i]!;
      // Shrink out over the last second.
      const k = Math.min(1, (PHYSICS.chunkRemoveAfter - c.age) / 1);
      _s.copy(c.size).multiplyScalar(Math.max(0.01, k));
      _m.compose(c.pos, c.quat, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (let i = this.chunks.length - 1; i >= 0; i--) this.removeAt(i);
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
