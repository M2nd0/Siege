/**
 * Forest (TECH_PLAN §11.3): three tree types as `InstancedMesh`es, seeded placement with one
 * tree per 30 m² of forest cells. Trees are visual only (the sim treats forest as terrain).
 */
import type { BufferGeometry } from 'three';
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { modelGeometry } from './props';
import { CellFlag, RENDER, createRng, sampleHeight, type BuiltMap } from '@siege/shared';

function colored(g: BufferGeometry, hex: number): BufferGeometry {
  const c = new Color(hex);
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  const n = out.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new Float32BufferAttribute(arr, 3));
  return out;
}

function at(g: BufferGeometry, y: number): BufferGeometry {
  g.translate(0, y, 0);
  return g;
}

/** Tree geometries (height ≈ 1 unit before scaling to ~8–14 m). */
export function treeGeometries(): BufferGeometry[] {
  const trunk = (h: number, r: number): BufferGeometry =>
    colored(at(new CylinderGeometry(r * 0.7, r, h, 6), h / 2), 0x4a3524);
  // 1) Spruce: stacked cones.
  const spruce = mergeGeometries([
    trunk(0.25, 0.05),
    colored(at(new ConeGeometry(0.32, 0.45, 7), 0.4), 0x1f3a24),
    colored(at(new ConeGeometry(0.25, 0.4, 7), 0.62), 0x24452a),
    colored(at(new ConeGeometry(0.17, 0.32, 7), 0.82), 0x2a4f30),
  ])!;
  // 2) Broadleaf: round crown.
  const oak = mergeGeometries([
    trunk(0.45, 0.06),
    colored(at(new IcosahedronGeometry(0.33, 0), 0.68), 0x355a2a),
  ])!;
  // 3) Tall pine: long trunk, small crown.
  const pine = mergeGeometries([
    trunk(0.6, 0.04),
    colored(at(new ConeGeometry(0.2, 0.5, 6), 0.8), 0x2c4a2e),
  ])!;
  return [spruce, oak, pine];
}

export interface Forest {
  meshes: InstancedMesh[];
  count: number;
  dispose(): void;
}

export function buildForest(
  map: BuiltMap,
  patch: <M extends Material>(m: M) => M,
  density = 1,
): Forest {
  const N = map.size;
  const cells: number[] = [];
  for (let i = 0; i < N * N; i++) if (map.cellFlags[i]! & CellFlag.FOREST) cells.push(i);
  const rng = createRng(0x7ee5);
  // Generated tree models when loaded (P12-5), else the procedural trees of P6.
  const models = ['env.tree_pine', 'env.tree_oak', 'env.tree_birch']
    .map((id) => modelGeometry(id))
    .filter((m) => m !== null);
  const useModels = models.length === 3;
  const geos = useModels ? models.map((m) => m!.geo) : treeGeometries().slice(0, RENDER.treeTypes);
  // The model trees have ~3× the triangles of the P6 ones: a third of the instances at 1.6× size keep the
  // canopy coverage while the software-GL frame time stays close to the placeholder forest.
  const count = Math.round(cells.length * RENDER.treeDensity * density * (useModels ? 0.3 : 1));
  const unit = useModels ? models.map((m) => 1 / m!.h) : geos.map(() => 1);
  const per: Matrix4[][] = geos.map(() => []);
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const cell = cells[Math.floor(rng.next() * cells.length)]!;
    const x = (cell % N) + rng.next();
    const z = Math.floor(cell / N) + rng.next();
    const type = Math.floor(rng.next() * geos.length);
    const s = (6 + rng.next() * 4) * unit[type]! * (useModels ? 1.6 : 1);
    q.setFromAxisAngle(up, rng.next() * Math.PI * 2);
    const m = new Matrix4().compose(
      new Vector3(x, sampleHeight(map, x, z) - 0.1, z),
      q,
      new Vector3(s * (0.85 + rng.next() * 0.3), s, s * (0.85 + rng.next() * 0.3)),
    );
    per[type]!.push(m);
  }
  const material = useModels
    ? (models[0]!.mat.clone() as MeshStandardMaterial)
    : new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  // Pack trees are painted bright for a daylight palette: pull them towards the dusk scene.
  if (useModels) material.color.setRGB(0.62, 0.78, 0.55);
  patch(material);
  const meshes = geos.map((g, t) => {
    const list = per[t]!;
    const im = new InstancedMesh(g, material, Math.max(1, list.length));
    im.count = list.length;
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = false; // forest shadows cost more than they add at commander zoom
    im.receiveShadow = true;
    im.computeBoundingSphere();
    im.name = `trees${t}`;
    return im;
  });
  return {
    meshes,
    count,
    dispose() {
      for (const g of geos) g.dispose();
      material.dispose();
      for (const m of meshes) m.dispose();
    },
  };
}
