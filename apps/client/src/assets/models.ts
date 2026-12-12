/**
 * Model store (TECH_PLAN §14.1, P12-3..5): loads every GLB listed in `/assets/manifest.json`
 * once, before a match scene is built. `AssetRegistry.create` uses a loaded model when there
 * is one and falls back to the P6 placeholder otherwise (missing file, load error, or the
 * `?placeholders=1` developer switch), so the game stays playable without assets.
 */
import { Box3, Vector3, type AnimationClip, type Group } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface ModelSource {
  id: string;
  scene: Group;
  clips: AnimationClip[];
  skinned: boolean;
  /** The model has `team_*` material slots (pack models usually do not: the renderer adds a marker). */
  teamTinted: boolean;
  /** Bounding box size of the rest pose (m). */
  size: Vector3;
  /** Bounding box centre (x, z) and base (y) of the rest pose. */
  min: Vector3;
  max: Vector3;
}

interface ManifestFile {
  models: Record<string, { file: string; skinned: boolean }>;
}

const store = new Map<string, ModelSource>();
let enabled = true;

/** `?placeholders=1` (or tests) force the placeholder path. */
export function setModelsEnabled(on: boolean): void {
  enabled = on;
}

export function modelsEnabled(): boolean {
  return enabled;
}

export function getModel(id: string): ModelSource | undefined {
  return enabled ? store.get(id) : undefined;
}

export function modelCount(): number {
  return store.size;
}

/** Test hook: registers a model without loading a file. */
export function registerModel(m: ModelSource): void {
  store.set(m.id, m);
}

export function clearModels(): void {
  store.clear();
}

export function sourceFromScene(id: string, scene: Group, clips: AnimationClip[]): ModelSource {
  scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(scene);
  let skinned = false;
  let teamTinted = false;
  scene.traverse((o) => {
    if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned = true;
    const m = (o as { material?: { name?: string } }).material;
    if (m?.name?.startsWith('team_')) teamTinted = true;
  });
  return {
    id,
    scene,
    clips,
    skinned,
    teamTinted,
    size: box.getSize(new Vector3()),
    min: box.min.clone(),
    max: box.max.clone(),
  };
}

let loading: Promise<number> | null = null;

/**
 * Loads all models once. Resolves with the number of models available; never rejects (a
 * failure leaves the placeholders in place).
 */
export function loadModels(base = '/assets'): Promise<number> {
  if (store.size > 0) return Promise.resolve(store.size);
  loading ??= (async () => {
    try {
      const r = await fetch(`${base}/manifest.json`);
      if (!r.ok) return 0;
      const manifest = (await r.json()) as ManifestFile;
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      await Promise.all(
        Object.entries(manifest.models).map(async ([id, e]) => {
          try {
            const gltf = await loader.loadAsync(`${base}/${e.file}`);
            store.set(id, sourceFromScene(id, gltf.scene, gltf.animations));
          } catch (err) {
            console.warn(`model ${id} failed to load, using the placeholder`, err);
          }
        }),
      );
    } catch (err) {
      console.warn('model manifest failed to load, using placeholders', err);
    }
    return store.size;
  })();
  return loading;
}
