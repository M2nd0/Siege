/**
 * Props (P12-5): rocks scattered over the map as instanced meshes and standing torches at the
 * gates and the keep. Visual only: the sim does not know about them. Falls back to nothing when
 * the models are not loaded (the placeholder torches are the point lights alone).
 */
import {
  Float32BufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CellFlag,
  ROUTE_IDS,
  createRng,
  distPointPolyline,
  sampleHeight,
  type BuiltMap,
} from '@siege/shared';
import { getModel } from '../../assets/models';

/** Torch positions (x, z): gates, bridge head, keep and the west weak wall. */
export const TORCH_POSITIONS: readonly (readonly [number, number])[] = [
  [159, 122],
  [159, 134],
  [150, 120],
  [150, 136],
  [126, 122],
  [126, 134],
  [112, 132],
  [74, 128],
];
export const TORCH_HEIGHT = 3.2;

const ROCK_COUNT = 160;
const ROCK_IDS = ['env.rock_a', 'env.rock_b', 'env.rock_c'] as const;

/** One merged geometry (world transform baked) and its first material of a loaded model. */
export function modelGeometry(
  id: string,
): { geo: BufferGeometry; mat: Material; h: number } | null {
  const src = getModel(id);
  if (!src) return null;
  const geos: BufferGeometry[] = [];
  let mat: Material | null = null;
  src.scene.updateMatrixWorld(true);
  src.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const g = o.geometry.clone() as BufferGeometry;
    // Built models are meshopt-quantised (normalised Int16): expand to float before transforming.
    for (const k of Object.keys(g.attributes)) {
      const a = g.getAttribute(k);
      if (a.array instanceof Float32Array) continue;
      const f = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++)
        for (let j = 0; j < a.itemSize; j++) f[i * a.itemSize + j] = a.getComponent(i, j);
      g.setAttribute(k, new Float32BufferAttribute(f, a.itemSize));
    }
    g.applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'uv') g.deleteAttribute(k);
    }
    const flat = g.index ? g.toNonIndexed() : g;
    // Pack models colour by material factor: bake it into vertex colours so that all parts of a
    // model (leaves, bark) can share one material and one draw call.
    if (!flat.getAttribute('color')) {
      const c = (o.material as MeshStandardMaterial).color;
      const n = flat.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
      flat.setAttribute('color', new Float32BufferAttribute(arr, 3));
    }
    // A mirrored node flips the winding that the mesh would have corrected at draw time.
    if (o.matrixWorld.determinant() < 0) {
      for (const a of Object.values(flat.attributes)) {
        const n = a.itemSize;
        const arr = a.array as Float32Array;
        for (let t = 0; t + 2 < a.count; t += 3) {
          for (let k = 0; k < n; k++) {
            const i1 = (t + 1) * n + k;
            const i2 = (t + 2) * n + k;
            const tmp = arr[i1]!;
            arr[i1] = arr[i2]!;
            arr[i2] = tmp;
          }
        }
      }
    }
    geos.push(flat);
    mat ??= vertexColorMaterial();
  });
  if (!geos.length || !mat) return null;
  const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos);
  if (!merged) return null;
  // Origin at the base centre.
  merged.computeBoundingBox();
  const b = merged.boundingBox!;
  merged.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  merged.computeBoundingBox();
  return { geo: merged, mat, h: Math.max(0.01, b.max.y - b.min.y) };
}

let sharedMat: MeshStandardMaterial | null = null;
/** One vertex-coloured material for all instanced environment models (cloned per match). */
function vertexColorMaterial(): Material {
  sharedMat ??= new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  return sharedMat;
}

export interface Props {
  objects: Object3D[];
  dispose(): void;
}

export function buildProps(map: BuiltMap, patch: <M extends Material>(m: M) => M): Props {
  const objects: Object3D[] = [];
  const disposables: { dispose(): void }[] = [];
  const N = map.size;

  // ---- rocks
  const parts = ROCK_IDS.map((id) => modelGeometry(id)).filter((p) => p !== null);
  if (parts.length > 0) {
    const rng = createRng(0x70c5);
    const routes = ROUTE_IDS.map((r) => map.def.routes[r]);
    const R = map.def.outerWall.rect;
    const pad = map.def.moat.width + 6;
    const lists: Matrix4[][] = parts.map(() => []);
    const q = new Quaternion();
    const up = new Vector3(0, 1, 0);
    let placed = 0;
    for (let tries = 0; placed < ROCK_COUNT && tries < ROCK_COUNT * 20; tries++) {
      const x = 4 + rng.next() * (N - 8);
      const z = 4 + rng.next() * (N - 8);
      if (x > R.x0 - pad && x < R.x1 + pad + 8 && z > R.z0 - pad && z < R.z1 + pad) continue;
      const cell = Math.floor(z) * N + Math.floor(x);
      const f = map.cellFlags[cell]!;
      if (f & (CellFlag.MOAT | CellFlag.INSIDE_OUTER | CellFlag.DEPLOY)) continue;
      // Half of the rocks sit in the forest, the rest anywhere off the routes.
      if (!(f & CellFlag.FOREST) && rng.next() < 0.5) continue;
      if (routes.some((l) => distPointPolyline({ x, z }, l) < 5)) continue;
      const k = Math.floor(rng.next() * parts.length);
      const p = parts[k]!;
      const size = 0.6 + rng.next() * rng.next() * 1.6;
      const s = size / Math.max(0.01, p.h);
      q.setFromAxisAngle(up, rng.next() * Math.PI * 2);
      lists[k]!.push(
        new Matrix4().compose(
          new Vector3(x, sampleHeight(map, x, z) - size * 0.12, z),
          q,
          new Vector3(s * (0.8 + rng.next() * 0.5), s * (0.7 + rng.next() * 0.5), s),
        ),
      );
      placed++;
    }
    parts.forEach((p, k) => {
      const list = lists[k]!;
      if (!list.length) return;
      const mat = patch(p.mat.clone());
      (mat as MeshStandardMaterial).color.setRGB(0.7, 0.68, 0.65);
      const im = new InstancedMesh(p.geo, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.name = `rocks${k}`;
      objects.push(im);
      disposables.push(p.geo, mat, im);
    });
  }

  // ---- torches
  const torch = modelGeometry('env.torch');
  const src = getModel('env.torch');
  if (torch && src) {
    // Keep the glow material of the flame: use the cloned scene, not the merged geometry.
    for (const [x, z] of TORCH_POSITIONS) {
      const o = src.scene.clone(true);
      o.traverse((c) => {
        if (c instanceof Mesh) {
          c.material = patch((c.material as Material).clone());
          disposables.push(c.material as Material);
        }
      });
      const s = TORCH_HEIGHT / Math.max(0.01, src.size.y);
      o.scale.setScalar(s);
      o.position.set(x, sampleHeight(map, x, z), z);
      o.name = 'torch';
      objects.push(o);
    }
    disposables.push(torch.geo);
  }
  return {
    objects,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
