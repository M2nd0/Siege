/**
 * ModelBuilder: collects geometry parts per material and per node (static models) or per bone
 * (skinned models, every part 100 % bound to one bone) and produces a three.js Group.
 * All geometry is authored in model space (1 unit = 1 m, y up, forward = +Z, rest pose).
 */
import {
  Bone,
  BufferAttribute,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Vector3,
  type Material,
} from 'three';
import { merge, type Geo } from './parts';

export type MatName =
  | 'body'
  | 'metal'
  | 'cloth'
  | 'team_primary'
  | 'team_trim'
  | 'glow_cyan'
  | 'glow_magic'
  | 'glow_fire'
  | 'glow_gold'
  | 'glow_ice';

const GLOW: Record<string, number> = {
  glow_cyan: 0x7cf2ff,
  glow_magic: 0xb56bff,
  glow_fire: 0xff7a1a,
  glow_gold: 0xffd070,
  glow_ice: 0x7fe3ff,
};

const matCache = new Map<MatName, Material>();

/** Named materials; `team_primary` / `team_trim` are white-ish so the client can tint them. */
export function material(name: MatName): Material {
  let m = matCache.get(name);
  if (m) return m;
  if (name in GLOW) {
    m = new MeshStandardMaterial({
      color: GLOW[name]!,
      emissive: GLOW[name]!,
      emissiveIntensity: 2,
      roughness: 0.3,
    });
  } else if (name === 'team_primary') {
    m = new MeshStandardMaterial({ color: 0x3d7bff, roughness: 0.8 });
  } else if (name === 'team_trim') {
    m = new MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.7 });
  } else if (name === 'metal') {
    m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.65 });
  } else if (name === 'cloth') {
    m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide });
  } else {
    m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  }
  m.name = name;
  matCache.set(name, m);
  return m;
}

interface NodeDef {
  name: string;
  parent: string | null;
  /** World-space pivot (model space). */
  origin: Vector3;
}

export class ModelBuilder {
  readonly root = new Group();
  private nodes = new Map<string, NodeDef>();
  private parts = new Map<string, Map<MatName, Geo[]>>();
  private order: string[] = [];

  constructor(public readonly name: string) {
    this.root.name = name;
    this.nodes.set('root', { name: 'root', parent: null, origin: new Vector3() });
    this.order.push('root');
  }

  /** Declares a named node (moving part) with its pivot in model space. */
  node(name: string, parent: string, origin: [number, number, number]): this {
    this.nodes.set(name, { name, parent, origin: new Vector3(...origin) });
    this.order.push(name);
    return this;
  }

  add(mat: MatName, geo: Geo | Geo[], node = 'root'): this {
    if (Array.isArray(geo) && geo.length === 0) return this;
    const byMat = this.parts.get(node) ?? new Map<MatName, Geo[]>();
    this.parts.set(node, byMat);
    const arr = byMat.get(mat) ?? [];
    byMat.set(mat, arr);
    if (Array.isArray(geo)) arr.push(...geo);
    else arr.push(geo);
    return this;
  }

  /** Static model: one Group per node holding one merged Mesh per material. */
  build(): Group {
    const groups = new Map<string, Group>();
    for (const n of this.order) {
      const def = this.nodes.get(n)!;
      const g = n === 'root' ? this.root : new Group();
      g.name = n;
      const po = def.parent ? this.nodes.get(def.parent)!.origin : new Vector3();
      g.position.copy(def.origin).sub(po);
      groups.set(n, g);
      if (def.parent) groups.get(def.parent)!.add(g);
      const byMat = this.parts.get(n);
      if (!byMat) continue;
      for (const [mn, geos] of byMat) {
        const m = merge(geos.map((x) => x.clone().translate(-def.origin.x, -def.origin.y, -def.origin.z)));
        const mesh = new Mesh(m, material(mn));
        mesh.name = `${n}_${mn}`;
        g.add(mesh);
      }
    }
    return this.root;
  }

  /**
   * Skinned model: nodes are bones. Returns the root group holding the bone hierarchy and one
   * SkinnedMesh per material, bound to one shared Skeleton.
   */
  buildSkinned(): { group: Group; skeleton: Skeleton } {
    const bones: Bone[] = [];
    const byName = new Map<string, Bone>();
    for (const n of this.order) {
      if (n === 'root') continue;
      const def = this.nodes.get(n)!;
      const b = new Bone();
      b.name = n;
      const po = def.parent && def.parent !== 'root' ? this.nodes.get(def.parent)!.origin : new Vector3();
      b.position.copy(def.origin).sub(po);
      byName.set(n, b);
      bones.push(b);
      if (def.parent && def.parent !== 'root') byName.get(def.parent)!.add(b);
    }
    const rootBones = bones.filter((b) => !b.parent);
    for (const b of rootBones) this.root.add(b);
    this.root.updateMatrixWorld(true);
    const skeleton = new Skeleton(bones);
    // Merge per material: parts of all bones with skin attributes.
    const mats = new Set<MatName>();
    for (const byMat of this.parts.values()) for (const k of byMat.keys()) mats.add(k);
    for (const mn of mats) {
      const geos: Geo[] = [];
      for (const [node, byMat] of this.parts) {
        const list = byMat.get(mn);
        if (!list) continue;
        const idx = node === 'root' ? 0 : bones.findIndex((b) => b.name === node);
        for (const g of list) {
          const c = g.clone();
          const n = c.getAttribute('position').count;
          const si = new Uint16Array(n * 4);
          const sw = new Float32Array(n * 4);
          for (let i = 0; i < n; i++) {
            si[i * 4] = idx;
            sw[i * 4] = 1;
          }
          c.setAttribute('skinIndex', new BufferAttribute(si, 4));
          c.setAttribute('skinWeight', new BufferAttribute(sw, 4));
          geos.push(c);
        }
      }
      if (!geos.length) continue;
      const mesh = new SkinnedMesh(merge(geos), material(mn));
      mesh.name = `skin_${mn}`;
      this.root.add(mesh);
      mesh.bind(skeleton);
    }
    return { group: this.root, skeleton };
  }
}
