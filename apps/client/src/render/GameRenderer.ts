/**
 * The battle scene (TECH_PLAN §11.3): one WebGLRenderer (ACES, sRGB), a dusk directional light
 * with a 2048 shadow map that follows the camera target, a hemisphere light, exponential fog,
 * torches at the gates, the terrain, moat, forest and static castle, the entity layer and the
 * fog-of-war texture.
 */
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  Matrix4,
  PointLight,
  Raycaster,
  Scene,
  Vector2,
  SRGBColorSpace,
  WebGLRenderer,
  type Material,
  type Object3D,
} from 'three';
import {
  CAMERA,
  HERO_VIEW,
  RENDER,
  WALLWALK_NONE,
  sampleHeight,
  type BuiltMap,
  type HeroClass,
  type ViewEntity,
} from '@siege/shared';
import { camPose, type CamState } from '../camera/commanderCamera';
import type { MatchState } from '../game/MatchState';
import { EntityRenderer } from './entities/EntityRenderer';
import { FogOfWar } from './fogOfWar';
import { buildStaticCastle, type StaticCastle } from './world/castle';
import { buildForest, type Forest } from './world/forest';
import { buildProps, TORCH_HEIGHT, TORCH_POSITIONS, type Props } from './world/props';
import { setLowTextures } from './worldTextures';
import { buildMoatWater, buildTerrain, waterMaterial } from './world/terrain';
import { disposeAssetCaches } from '../assets/AssetRegistry';
import { Overlays } from './overlays';
import { HeroFx, ViewModel } from './heroView';
import { BattleFx } from '../fx/effects';
import { getGfx } from '../fx/gfx';
import type { InterpolatedEntity } from '../net/interp';

/** Selection ring radius per entity (m). */
function ringRadius(e: ViewEntity, size: (e: ViewEntity) => { w: number; d: number }): number {
  if (e.kind === 'Structure') {
    const s = size(e);
    return Math.max(s.w, s.d) * 0.6 + 0.4;
  }
  if (e.kind === 'Hero') return 1;
  if (e.type === 'troll') return 1.6;
  if (e.type === 'ram' || e.type === 'catapult') return 2.2;
  if (e.type === 'siegeTower') return 3;
  return 0.7;
}

export interface GroundPick {
  x: number;
  y: number;
  z: number;
  layer: 0 | 1;
}

export class GameRenderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly fog: FogOfWar;
  readonly entities: EntityRenderer;
  readonly overlays: Overlays;
  private readonly raycaster = new Raycaster();
  /** Reused by `viewProj` (called per mouse move / box select). */
  private readonly vp = new Matrix4();
  private readonly sun: DirectionalLight;
  private readonly forest: Forest;
  private readonly castle: StaticCastle;
  private readonly props: Props;
  private readonly disposables: { dispose(): void }[] = [];
  private fogVersion = -1;
  private fogAt = -Infinity;
  readonly fx: HeroFx;
  /** Ragdolls, fracture and particle effects (P13). */
  readonly battle: BattleFx;
  private readonly gfx = getGfx();
  private lastFrame = 0;
  private viewModel: ViewModel | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly map: BuiltMap,
  ) {
    const r = new WebGLRenderer({
      antialias: this.gfx.antialias,
      powerPreference: 'high-performance',
    });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2) * this.gfx.renderScale);
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 1.2;
    r.shadowMap.enabled = this.gfx.shadows;
    r.shadowMap.type = PCFShadowMap;
    r.domElement.className = 'scene-canvas';
    host.appendChild(r.domElement);
    this.renderer = r;

    const sky = new Color(0x2b3a4f);
    this.scene.background = sky;
    this.scene.fog = new FogExp2(0x34404f, RENDER.fogDensity);

    this.camera = new PerspectiveCamera(CAMERA.fovDeg, 1, 0.5, 1200);

    // Lights: dusk sun, sky/ground hemisphere.
    this.scene.add(new HemisphereLight(0xb4c6e4, 0x4a3c2c, 1.7));
    const sun = new DirectionalLight(0xffd2a8, 3.4);
    sun.castShadow = this.gfx.shadows;
    sun.shadow.mapSize.set(this.gfx.shadowMapSize, this.gfx.shadowMapSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.4;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    this.fog = new FogOfWar(map.size);
    const patch = <M extends Material>(m: M): M => this.fog.patch(m);

    setLowTextures(this.gfx.lowTextures);
    const terrain = buildTerrain(map);
    patch(terrain.mesh.material as Material);
    this.scene.add(terrain.mesh);
    this.disposables.push(terrain.geometry, terrain.mesh.material as Material, terrain.texture);
    const water = waterMaterial();
    patch(water);
    const moat = buildMoatWater(map, water);
    this.scene.add(moat);
    this.disposables.push(water, moat.geometry);

    this.forest = buildForest(map, patch, this.gfx.treeDensity);
    for (const m of this.forest.meshes) this.scene.add(m);
    this.castle = buildStaticCastle(map, patch);
    this.scene.add(this.castle.group);

    // Torch models and rocks (P12-5); torch point lights at the gates and the keep (shadowless).
    this.props = buildProps(map, patch);
    for (const o of this.props.objects) this.scene.add(o);
    for (const [x, z] of TORCH_POSITIONS.slice(0, RENDER.maxTorchLights)) {
      const l = new PointLight(0xff9a4a, 30, 22, 2);
      l.position.set(x, sampleHeight(map, x, z) + TORCH_HEIGHT + 0.2, z);
      this.scene.add(l);
    }

    this.entities = new EntityRenderer(this.scene, map, { patchStructure: patch });
    this.overlays = new Overlays(this.scene, map);
    this.fx = new HeroFx(this.scene);
    this.battle = new BattleFx(this.scene, map, this.gfx);
    this.entities.configure(this.gfx);
    this.battle.entities = this.entities;
    this.entities.fx = this.battle;
    this.scene.add(this.camera);
    // Terrain, water, forest and castle never move: skip their matrix updates every frame.
    this.scene.updateMatrixWorld(true);
    for (const o of [terrain.mesh, moat, ...this.forest.meshes, this.castle.group]) {
      o.traverse((c) => {
        c.matrixAutoUpdate = false;
      });
    }
    this.resize();
  }

  resize(): void {
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Places the camera; the sun's shadow box follows the camera target. */
  applyCamera(cam: CamState): void {
    const ground = sampleHeight(this.map, cam.x, cam.z);
    const p = camPose(cam, ground);
    this.camera.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.camera.lookAt(p.target.x, p.target.y, p.target.z);
    const span = Math.max(40, cam.height * 1.6);
    const s = this.sun.shadow.camera;
    s.left = -span;
    s.right = span;
    s.top = span;
    s.bottom = -span;
    s.near = 1;
    s.far = 400;
    s.updateProjectionMatrix();
    this.sun.position.set(p.target.x - 90, 140, p.target.z + 60);
    this.sun.target.position.set(p.target.x, 0, p.target.z);
  }

  /**
   * First-person camera blended from the commander pose (TECH_PLAN §11.5): `blend` 0 = the
   * commander view, 1 = the hero's eye. FOV, far plane and fog distance follow the blend.
   */
  applyHeroCamera(
    eye: { x: number; y: number; z: number },
    yaw: number,
    pitch: number,
    blend: number,
    from: CamState,
    fovDeg: number,
  ): void {
    const cp = Math.cos(pitch);
    const look = {
      x: eye.x + Math.sin(yaw) * cp * 10,
      y: eye.y + Math.sin(pitch) * 10,
      z: eye.z + Math.cos(yaw) * cp * 10,
    };
    const ground = sampleHeight(this.map, from.x, from.z);
    const c = camPose(from, ground);
    const k = Math.max(0, Math.min(1, blend));
    const e = k * k * (3 - 2 * k);
    const lerp = (a: number, b: number): number => a + (b - a) * e;
    this.camera.position.set(lerp(c.pos.x, eye.x), lerp(c.pos.y, eye.y), lerp(c.pos.z, eye.z));
    this.camera.lookAt(
      lerp(c.target.x, look.x),
      lerp(c.target.y, look.y),
      lerp(c.target.z, look.z),
    );
    this.camera.fov = lerp(CAMERA.fovDeg, fovDeg);
    this.camera.far = e >= 1 ? HERO_VIEW.viewDistance : 1200;
    this.camera.updateProjectionMatrix();
    // Exponential fog reaching ~5 % at the view distance.
    const heroDensity = Math.sqrt(3) / HERO_VIEW.viewDistance;
    (this.scene.fog as FogExp2).density = lerp(RENDER.fogDensity, heroDensity);
    this.applyShadowTarget(this.camera.position.x, this.camera.position.z, 50);
  }

  /** Back to the commander camera settings. */
  resetHeroCamera(): void {
    this.camera.fov = CAMERA.fovDeg;
    this.camera.far = 1200;
    this.camera.updateProjectionMatrix();
    (this.scene.fog as FogExp2).density = RENDER.fogDensity;
  }

  private applyShadowTarget(x: number, z: number, span: number): void {
    const s = this.sun.shadow.camera;
    s.left = -span;
    s.right = span;
    s.top = span;
    s.bottom = -span;
    s.near = 1;
    s.far = 400;
    s.updateProjectionMatrix();
    this.sun.position.set(x - 90, 140, z + 60);
    this.sun.target.position.set(x, 0, z);
  }

  /** Shows the first-person weapon of `heroClass` (null removes it). */
  setViewModel(heroClass: HeroClass | null): ViewModel | null {
    if (this.viewModel) {
      this.viewModel.dispose();
      this.viewModel = null;
    }
    if (heroClass) this.viewModel = new ViewModel(this.camera, heroClass);
    return this.viewModel;
  }

  get hasViewModel(): boolean {
    return this.viewModel !== null;
  }

  render(state: MatchState, now: number): void {
    this.battle.lookup = (id) => state.latest.get(id);
    // The visibility texture is rebuilt on change; low presets cap that to `fogHz` (the grid
    // changes at the 20 Hz tick rate and the rebuild + upload is pure overhead beyond a few Hz).
    const fogGap = this.gfx.fogHz > 0 ? 1000 / this.gfx.fogHz : 0;
    if (state.fogVersion !== this.fogVersion && state.fogDim > 0 && now - this.fogAt >= fogGap) {
      this.fogVersion = state.fogVersion;
      this.fogAt = now;
      this.fog.update(state.fog, state.explored, state.fogDim);
    }
    const samples = state.interp.sample(now);
    this.entities.sync(samples, state.side, this.camera, now, state.lastDamaged);
    const rings = [];
    for (const id of this.entities.selected) {
      const p = this.entities.positionOf(id);
      const e = state.latest.get(id);
      if (!p || !e) continue;
      const r = ringRadius(e, (x) => this.entities.structureSize(x));
      rings.push({ ...p, r, own: e.side === state.side });
    }
    this.overlays.setRings(rings);
    this.overlays.update(now);
    this.fx.update(now);
    this.updateBattle(samples, now);
    this.renderer.render(this.scene, this.camera);
  }

  private updateBattle(samples: readonly InterpolatedEntity[], now: number): void {
    const dt = this.lastFrame > 0 ? (now - this.lastFrame) / 1000 : 0;
    this.lastFrame = now;
    this.battle.update(dt, now, samples, {
      heightPx: this.renderer.domElement.height,
      fovDeg: this.camera.fov,
    });
  }

  /** Canvas size in CSS pixels. */
  viewSize(): { w: number; h: number } {
    const el = this.renderer.domElement;
    return { w: el.clientWidth || 1, h: el.clientHeight || 1 };
  }

  /** Column-major view-projection matrix of the current camera. */
  viewProj(): ArrayLike<number> {
    this.camera.updateMatrixWorld();
    return this.vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
      .elements;
  }

  private ray(cssX: number, cssY: number): void {
    const { w, h } = this.viewSize();
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new Vector2((cssX / w) * 2 - 1, 1 - (cssY / h) * 2), this.camera);
  }

  /**
   * Ground point under the cursor: the wall-walk surface where the ray crosses it above a
   * wall-walk cell (layer 1), otherwise the heightfield (iterated plane intersection).
   */
  pickGround(cssX: number, cssY: number): GroundPick | null {
    this.ray(cssX, cssY);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    if (d.y > -1e-4) return null;
    const map = this.map;
    const N = map.size;
    const wh = map.wallWalkHeight;
    const tw = (wh - o.y) / d.y;
    if (tw > 0) {
      const x = o.x + d.x * tw;
      const z = o.z + d.z * tw;
      if (x >= 0 && z >= 0 && x < N && z < N) {
        const c = Math.floor(z) * N + Math.floor(x);
        if (map.wallWalkOwner[c] !== WALLWALK_NONE) return { x, y: wh, z, layer: 1 };
      }
    }
    let h = 0;
    let x = o.x;
    let z = o.z;
    for (let i = 0; i < 5; i++) {
      const t = (h - o.y) / d.y;
      x = o.x + d.x * t;
      z = o.z + d.z * t;
      h = sampleHeight(map, Math.max(0, Math.min(N, x)), Math.max(0, Math.min(N, z)));
    }
    if (x < 0 || z < 0 || x > N || z > N) return null;
    return { x, y: h, z, layer: 0 };
  }

  /** Entity whose drawn mesh is under the cursor. */
  pickEntity(cssX: number, cssY: number): number | null {
    this.ray(cssX, cssY);
    const hits = this.raycaster.intersectObject(this.entities.root, true);
    for (const h of hits) {
      let o: Object3D | null = h.object;
      while (o && o !== this.entities.root) {
        const id = o.userData.entityId as number | undefined;
        if (id !== undefined) return id;
        o = o.parent;
      }
    }
    return null;
  }

  /** Renders and counts distinct colours on a pixel grid (e2e "canvas is non-blank"). */
  sampleColors(grid = 16): number {
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const px = new Uint8Array(4);
    const seen = new Set<number>();
    for (let i = 0; i < grid; i++) {
      for (let j = 0; j < grid; j++) {
        gl.readPixels(
          Math.floor(((i + 0.5) * w) / grid),
          Math.floor(((j + 0.5) * h) / grid),
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          px,
        );
        seen.add((px[0]! << 16) | (px[1]! << 8) | px[2]!);
      }
    }
    return seen.size;
  }

  dispose(): void {
    this.entities.dispose();
    this.overlays.dispose();
    this.viewModel?.dispose();
    this.fx.dispose();
    this.battle.dispose();
    this.forest.dispose();
    this.castle.dispose();
    this.props.dispose();
    this.fog.dispose();
    for (const d of this.disposables) d.dispose();
    disposeAssetCaches();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
