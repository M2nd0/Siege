/**
 * Rapier physics (TECH_PLAN §11.8, P13-1): WASM init (started at the menu so the match does not
 * hitch), a world with a static terrain collider, and a fixed 60 Hz step decoupled from the
 * render frame by an accumulator. Everything here is cosmetic and client only.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS, sampleHeight, type BuiltMap } from '@siege/shared';

export type Rapier = typeof RAPIER;

let ready: Promise<Rapier> | null = null;
let rapier: Rapier | null = null;

/** Starts (once) and awaits the WASM init. Safe to call repeatedly. */
export function initPhysics(): Promise<Rapier> {
  ready ??= RAPIER.init().then(() => {
    rapier = RAPIER;
    return RAPIER;
  });
  return ready;
}

/** The module when init has finished, else null (effects are skipped until then). */
export const physicsReady = (): Rapier | null => rapier;

/** Collision groups: terrain collides with ragdoll bodies and chunks, which ignore each other. */
export const GROUP_GROUND = 0x0001_0006;
export const GROUP_BODY = 0x0002_0001;
export const GROUP_CHUNK = 0x0004_0001;

/** Number of fixed steps to run for `dt` real seconds; keeps the remainder (pure, tested). */
export function stepsFor(
  acc: number,
  dt: number,
  hz = PHYSICS.stepHz,
  max = PHYSICS.maxStepsPerFrame,
): { steps: number; acc: number } {
  const h = 1 / hz;
  let a = acc + dt;
  let n = 0;
  while (a >= h && n < max) {
    a -= h;
    n++;
  }
  // Spiral-of-death guard: drop what the cap could not run.
  if (n >= max) a = Math.min(a, h);
  return { steps: n, acc: a };
}

export class PhysicsWorld {
  readonly R: Rapier;
  readonly world: InstanceType<Rapier['World']>;
  private acc = 0;
  /** Fixed steps run so far (tests, bench). */
  steps = 0;

  constructor(R: Rapier, map: BuiltMap | null) {
    this.R = R;
    this.world = new R.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    this.world.timestep = 1 / PHYSICS.stepHz;
    if (map) this.addTerrain(map);
    else this.addFlatGround();
  }

  private addFlatGround(): void {
    const R = this.R;
    const body = this.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.world.createCollider(
      R.ColliderDesc.cuboid(500, 0.5, 500)
        .setTranslation(250, -0.5, 250)
        .setCollisionGroups(GROUP_GROUND),
      body,
    );
  }

  private addTerrain(map: BuiltMap): void {
    const R = this.R;
    const step = PHYSICS.groundStep;
    const n = Math.floor(map.size / step) + 1;
    const verts = new Float32Array(n * n * 3);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = Math.min(map.size, i * step);
        const z = Math.min(map.size, j * step);
        const o = (j * n + i) * 3;
        verts[o] = x;
        verts[o + 1] = sampleHeight(map, x, z);
        verts[o + 2] = z;
      }
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let k = 0;
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        idx.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], k);
        k += 6;
      }
    }
    const body = this.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.world.createCollider(
      R.ColliderDesc.trimesh(verts, idx).setCollisionGroups(GROUP_GROUND),
      body,
    );
  }

  /** Advances by `dt` real seconds in fixed steps; returns the steps run. */
  update(dt: number): number {
    const r = stepsFor(this.acc, Math.min(dt, 0.25));
    this.acc = r.acc;
    for (let i = 0; i < r.steps; i++) this.world.step();
    this.steps += r.steps;
    return r.steps;
  }

  dispose(): void {
    this.world.free();
  }
}
