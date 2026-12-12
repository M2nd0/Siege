/**
 * `?dev=gallery` (TECH_PLAN §14.3): shows every built model from /assets/manifest.json on a
 * turntable grid, grouped by category, each scaled to the same height so silhouettes can be
 * compared. Query: `id=<asset id>` single large view, `angle=<rad>` freezes the turntable,
 * `clip=<name>&time=<s>` poses skinned models, `cols=<n>` columns.
 */
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
  type AnimationClip,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ManifestEntry {
  file: string;
  source: 'pack' | 'meshy' | 'generated';
  tris: number;
  bytes: number;
  clips: string[];
  nodes: string[];
  skinned: boolean;
}
export interface Manifest {
  totalBytes: number;
  models: Record<string, ManifestEntry>;
}

export async function loadManifest(): Promise<Manifest> {
  const r = await fetch('/assets/manifest.json');
  if (!r.ok) throw new Error('manifest.json missing: run `pnpm assets:build`');
  return (await r.json()) as Manifest;
}

export function makeLoader(): GLTFLoader {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  return l;
}

function label(text: string, sub: string): Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(8,10,14,0.65)';
  g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#f3efe4';
  g.font = 'bold 34px sans-serif';
  g.textAlign = 'center';
  g.fillText(text, 256, 40);
  g.fillStyle = '#9fb0c4';
  g.font = '26px sans-serif';
  g.fillText(sub, 256, 78);
  const s = new Sprite(new SpriteMaterial({ map: new CanvasTexture(c), depthTest: false }));
  s.scale.set(3.6, 0.675, 1);
  s.renderOrder = 10;
  return s;
}

const ORDER = ['hero', 'unit', 'struct', 'castle', 'env', 'proj'];

export interface GalleryHandle {
  dispose(): void;
}

export function startGallery(canvas: HTMLCanvasElement, search: string): GalleryHandle {
  const q = new URLSearchParams(search);
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(
    canvas.clientWidth || window.innerWidth,
    canvas.clientHeight || window.innerHeight,
    false,
  );
  const scene = new Scene();
  scene.background = new Color(0x161b22);
  scene.add(new HemisphereLight(0xdfe8ff, 0x3a3326, 0.9), new AmbientLight(0xffffff, 0.2));
  const sun = new DirectionalLight(0xfff1d6, 1.7);
  sun.position.set(6, 10, 8);
  scene.add(sun);
  const camera = new PerspectiveCamera(32, 1, 0.1, 400);

  const mixers: AnimationMixer[] = [];
  const spinners: Object3D[] = [];
  let raf = 0;
  let disposed = false;
  const fixedAngle = q.has('angle') ? Number(q.get('angle')) : null;
  const clipName = q.get('clip');
  const clipTime = Number(q.get('time') ?? '0.4');
  const win = window as unknown as {
    __gallery?: { ready: boolean; count: number; error?: string };
  };
  win.__gallery = { ready: false, count: 0 };

  void (async () => {
    try {
      const manifest = await loadManifest();
      const loader = makeLoader();
      let ids = Object.keys(manifest.models).sort(
        (a, b) =>
          ORDER.indexOf(a.split('.')[0]!) - ORDER.indexOf(b.split('.')[0]!) || a.localeCompare(b),
      );
      const only = q.get('id');
      if (only) ids = ids.filter((i) => i === only);
      const cols = Number(q.get('cols') ?? (only ? 1 : 9));
      const pitch = 4.2;
      const H = 3.2;
      const rows = Math.ceil(ids.length / cols);
      const total = ids.length;
      for (let i = 0; i < total; i++) {
        const id = ids[i]!;
        const e = manifest.models[id]!;
        const gltf = await loader.loadAsync(`/assets/${e.file}`);
        const obj = cloneSkinned(gltf.scene) as Group;
        obj.updateMatrixWorld(true);
        const box = new Box3().setFromObject(obj);
        const size = box.getSize(new Vector3());
        const s = H / Math.max(size.y, size.x * 0.8, size.z * 0.8, 0.01);
        const holder = new Group();
        const inner = new Group();
        inner.add(obj);
        obj.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
        inner.scale.setScalar(s);
        holder.add(inner);
        const col = i % cols;
        const row = Math.floor(i / cols);
        holder.position.set(
          (col - (cols - 1) / 2) * pitch,
          0,
          (row - (rows - 1) / 2) * pitch * 1.45,
        );
        const ground = new Mesh(
          new CircleGeometry(1.9, 24),
          new MeshStandardMaterial({ color: 0x232a33, roughness: 1 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.01;
        holder.add(ground);
        const lb = label(id, `${e.tris} tris · ${size.y.toFixed(1)} m · ${e.source}`);
        lb.position.set(0, -0.35, 1.7);
        holder.add(lb);
        scene.add(holder);
        spinners.push(inner);
        if (fixedAngle !== null) inner.rotation.y = fixedAngle;
        if (gltf.animations.length) {
          const mixer = new AnimationMixer(obj);
          const clips: AnimationClip[] = gltf.animations;
          const clip = clips.find((c) => c.name === (clipName ?? 'idle')) ?? clips[0]!;
          const a = mixer.clipAction(clip);
          a.play();
          mixer.setTime(fixedAngle !== null || clipName ? clipTime : 0);
          mixers.push(mixer);
        }
        win.__gallery!.count = i + 1;
      }
      const w = (cols - 1) * pitch + 5;
      const d = (rows - 1) * pitch * 1.45 + 5;
      const fov = (camera.fov * Math.PI) / 180;
      const dist =
        Math.max(w / (2 * Math.tan(fov / 2) * camera.aspect), d / (2 * Math.tan(fov / 2))) *
          (only ? 0.5 : 1.0) +
        (only ? 3 : 4);
      camera.position.set(0, dist * (only ? 0.45 : 0.82), dist * (only ? 0.9 : 0.58));
      camera.lookAt(0, only ? 1.4 : 0.6, 0);
      win.__gallery!.ready = true;
    } catch (err) {
      win.__gallery!.error = String(err);
      console.error(err);
    }
  })();

  let last = performance.now();
  const frame = (now: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (
      canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
      canvas.height !== Math.floor(h * renderer.getPixelRatio())
    ) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (fixedAngle === null) {
      for (const s of spinners) s.rotation.y += dt * 0.6;
      if (!clipName) for (const m of mixers) m.update(dt);
    }
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      scene.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
    },
  };
}
