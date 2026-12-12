/**
 * Hit flash (UNIT_CONTROL v1.2 K6): for `CLIENT.hitFlashMs` the meshes of a hit unit swap to a
 * white-emissive clone of their material. Variants are cached per source material.
 */
import { Mesh, type Material, type Object3D } from 'three';

const variants = new Map<Material, Material>();

function variantOf(m: Material): Material {
  let v = variants.get(m);
  if (!v) {
    v = m.clone();
    const any = v as Material & {
      emissive?: { setHex(h: number): void };
      emissiveIntensity?: number;
      color?: { setHex(h: number): void };
    };
    if (any.emissive) {
      any.emissive.setHex(0xffffff);
      any.emissiveIntensity = 0.9;
    } else any.color?.setHex(0xffffff);
    variants.set(m, v);
  }
  return v;
}

export type FlashStore = Map<Mesh, Material | Material[]>;

/** Swaps every mesh below `obj` to its flash variant; returns what to restore. */
export function applyFlash(obj: Object3D): FlashStore {
  const store: FlashStore = new Map();
  obj.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    store.set(o, o.material);
    o.material = Array.isArray(o.material) ? o.material.map(variantOf) : variantOf(o.material);
  });
  return store;
}

export function clearFlash(store: FlashStore): void {
  for (const [mesh, mat] of store) mesh.material = mat;
  store.clear();
}

export function disposeFlashVariants(): void {
  for (const v of variants.values()) v.dispose();
  variants.clear();
}
