/**
 * AssetRegistry (TECH_PLAN §14.1): maps logical asset IDs (`unit.swordsman`,
 * `struct.arrowTower`, …) to a model source. Until P12 every ID uses a placeholder factory:
 * capsules for humanoids (1.8 m, team coloured), boxes for walls, cylinders for towers and a
 * glowing icosahedron for the core. Each type adds a distinct accessory so it can be told apart
 * from the commander camera. Geometries and materials are cached and shared.
 */
import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import {
  HERO_CLASSES,
  STRUCTURE_STATS,
  UNIT_TYPES,
  type ViewEntity,
  type ViewKind,
} from '@siege/shared';
import { createModelObject, disposeModelCaches } from './modelObject';
/** Per-rig bone maps (ragdoll + hit stagger use roles, not bone names). */
export { BONE_MAPS, boneMapFor, type BoneMap, type BoneRole } from './boneMap';

export interface AssetCtx {
  /** Viewer-relative team colour (own blue / enemy red). */
  team: number;
  /** Footprint width (x), depth (z) and height (m), for structures. */
  w: number;
  d: number;
  h: number;
  /** Cosmetic: hero skin tint (heroes only). */
  skin?: number;
  /** Cosmetic: wall / tower style tint (masonry structures only). */
  masonry?: number;
  /** Structure footprint is turned a quarter (yaw 90° / 270°). */
  quarter?: boolean;
  /** Map walls / gates: outward yaw (`render/world/wallFit`). */
  facing?: number;
}

export interface AssetEntry {
  id: string;
  /** `placeholder` until a GLB replaces it (P12). */
  source: 'placeholder';
  build(ctx: AssetCtx): Object3D;
}

// ------------------------------------------------------------------ caches

const geoCache = new Map<string, BufferGeometry>();
const matCache = new Map<string, Material>();

function geo<T extends BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g as T;
}

interface MatOpts {
  emissive?: number;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

export function mat(color: number, o: MatOpts = {}): MeshStandardMaterial {
  const key = `${color}|${o.emissive ?? 0}|${o.emissiveIntensity ?? 0}|${o.roughness ?? 0.8}|${o.metalness ?? 0}|${o.opacity ?? 1}`;
  let m = matCache.get(key) as MeshStandardMaterial | undefined;
  if (!m) {
    m = new MeshStandardMaterial({
      color,
      emissive: new Color(o.emissive ?? 0),
      emissiveIntensity: o.emissiveIntensity ?? 0,
      roughness: o.roughness ?? 0.8,
      metalness: o.metalness ?? 0,
      transparent: (o.opacity ?? 1) < 1,
      opacity: o.opacity ?? 1,
      depthWrite: (o.opacity ?? 1) >= 1,
      side: (o.opacity ?? 1) < 1 ? DoubleSide : FrontSide,
    });
    matCache.set(key, m);
  }
  return m;
}

const tintCache = new Map<string, Material>();

/** Structures whose masonry follows the owner's wall style (traps, ladders and the core do not). */
const MASONRY_TYPES: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
  'arrowTower',
  'ballista',
  'magicTower',
  'listeningPost',
  'woodWall',
  'stoneWall',
  'gate',
  'reinforcementGate',
]);

/** Mixes a wall-style colour into every material of `obj` except the team trim. */
function tintMasonry(obj: Object3D, team: number, to: number): void {
  obj.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material as MeshStandardMaterial;
    if (m.color.getHex() === team) return;
    const key = `${m.uuid}|${to}`;
    let t = tintCache.get(key);
    if (!t) {
      const c = m.clone();
      c.color.lerp(new Color(to), 0.55);
      t = c;
      tintCache.set(key, t);
    }
    o.material = t;
  });
}

/** Disposes every cached geometry and material (end of a match view). */
export function disposeAssetCaches(): void {
  disposeModelCaches();
  for (const m of tintCache.values()) m.dispose();
  tintCache.clear();
  for (const g of geoCache.values()) g.dispose();
  for (const m of matCache.values()) m.dispose();
  geoCache.clear();
  matCache.clear();
}

function mesh(g: BufferGeometry, m: Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): Mesh {
  const me = new Mesh(g, m);
  me.position.set(x, y, z);
  me.rotation.set(rx, ry, rz);
  me.castShadow = true;
  me.receiveShadow = true;
  return me;
}

const box = (w: number, h: number, d: number): BoxGeometry =>
  geo(`box${w}|${h}|${d}`, () => new BoxGeometry(w, h, d));
const cyl = (rt: number, rb: number, h: number, seg = 10): CylinderGeometry =>
  geo(`cyl${rt}|${rb}|${h}|${seg}`, () => new CylinderGeometry(rt, rb, h, seg));
const cone = (r: number, h: number, seg = 8): ConeGeometry =>
  geo(`cone${r}|${h}|${seg}`, () => new ConeGeometry(r, h, seg));
const octa = (r: number): OctahedronGeometry => geo(`octa${r}`, () => new OctahedronGeometry(r));
const sphere = (r: number, seg = 10): SphereGeometry =>
  geo(`sph${r}|${seg}`, () => new SphereGeometry(r, seg, Math.max(6, seg - 2)));
const torus = (r: number, t: number, arc = Math.PI): TorusGeometry =>
  geo(`tor${r}|${t}|${arc}`, () => new TorusGeometry(r, t, 6, 12, arc));

// ------------------------------------------------------------------ palette

const C = {
  skin: 0xd9b08c,
  steel: 0xb8c0c8,
  iron: 0x4a4e55,
  wood: 0x7a5230,
  darkWood: 0x4b3220,
  rope: 0xb59a6a,
  stone: 0x8d8a83,
  weakStone: 0x9b8a6e,
  innerStone: 0x6f6c68,
  leather: 0x5c4028,
  cloth: 0x2f4a2a,
  gold: 0xd4a53a,
  ice: 0x7fe3ff,
  fire: 0xff7a1a,
  magic: 0xb56bff,
  core: 0x7cf2ff,
  white: 0xe8e4da,
} as const;

// ------------------------------------------------------------------ humanoids

const HUMAN_H = 1.8;

/** Team-coloured capsule body (1.8 m) with a head; `scale` for heroes and the troll. */
function humanoid(team: number, scale = 1, bodyColor?: number): Group {
  const g = new Group();
  const r = 0.32;
  const len = HUMAN_H - 2 * r - 0.3;
  g.add(
    mesh(
      geo(`capsule${r}|${len}`, () => new CapsuleGeometry(r, len, 4, 10)),
      mat(bodyColor ?? team),
      0,
      r + len / 2,
      0,
    ),
  );
  g.add(mesh(sphere(0.17), mat(C.skin), 0, HUMAN_H - 0.17, 0));
  g.scale.setScalar(scale);
  return g;
}

/** Adds parts to a humanoid; positions are in the 1.8 m frame, +Z = forward. */
function withParts(g: Group, ...parts: Mesh[]): Group {
  for (const p of parts) g.add(p);
  return g;
}

const sword = (x = 0.38): Mesh =>
  mesh(box(0.07, 0.9, 0.04), mat(C.steel, { metalness: 0.6 }), x, 1.0, 0.25);
const roundShield = (): Mesh =>
  mesh(cyl(0.3, 0.3, 0.06, 12), mat(C.wood), -0.36, 1.0, 0.18, 0, 0, Math.PI / 2);

function unitPlaceholder(type: string, team: number): Object3D {
  switch (type) {
    case 'swordsman':
      return withParts(
        humanoid(team),
        sword(),
        mesh(box(0.3, 0.12, 0.3), mat(C.steel), 0, 1.72, 0),
      );
    case 'shieldbearer':
      return withParts(
        humanoid(team),
        mesh(box(0.75, 1.2, 0.1), mat(C.iron, { metalness: 0.4 }), 0, 0.9, 0.42),
      );
    case 'archer':
      return withParts(
        humanoid(team),
        mesh(torus(0.55, 0.03), mat(C.wood), -0.35, 1.05, 0.15, 0, Math.PI / 2, Math.PI / 2),
        mesh(cyl(0.08, 0.08, 0.6, 6), mat(C.leather), 0.15, 1.2, -0.3, 0.3),
      );
    case 'ladderBearer':
      return withParts(
        humanoid(team),
        mesh(box(0.06, 2.6, 0.06), mat(C.wood), -0.22, 1.4, -0.38, 0.25),
        mesh(box(0.06, 2.6, 0.06), mat(C.wood), 0.22, 1.4, -0.38, 0.25),
        mesh(box(0.5, 0.05, 0.05), mat(C.wood), 0, 1.4, -0.38, 0.25),
        mesh(box(0.5, 0.05, 0.05), mat(C.wood), 0, 2.0, -0.53, 0.25),
      );
    case 'sapper':
      return withParts(
        humanoid(team),
        mesh(cyl(0.03, 0.03, 1.1, 6), mat(C.wood), 0.35, 0.9, 0.2, 0.4),
        mesh(box(0.22, 0.28, 0.04), mat(C.iron), 0.35, 0.42, 0.42, 0.4),
        mesh(
          sphere(0.1, 8),
          mat(0xffd27a, { emissive: 0xffb040, emissiveIntensity: 1.5 }),
          -0.32,
          0.9,
          0.2,
        ),
      );
    case 'sniper':
      return withParts(
        humanoid(team),
        mesh(cone(0.26, 0.45), mat(C.cloth), 0, 1.85, -0.02),
        mesh(cyl(0.035, 0.035, 1.5, 6), mat(C.darkWood), 0.3, 1.25, 0.35, Math.PI / 2 - 0.2),
      );
    case 'footman':
      return withParts(humanoid(team), sword(), roundShield());
    case 'crossbowman':
      return withParts(
        humanoid(team),
        mesh(box(0.08, 0.08, 0.7), mat(C.darkWood), 0.2, 1.25, 0.35),
        mesh(box(0.7, 0.05, 0.05), mat(C.iron), 0.2, 1.25, 0.6),
      );
    case 'priest':
      return withParts(
        humanoid(team, 1, C.white),
        mesh(cone(0.2, 0.5, 6), mat(team), 0, 2.0, 0),
        mesh(
          sphere(0.1, 8),
          mat(C.gold, { emissive: 0xffd070, emissiveIntensity: 1.2 }),
          0.35,
          0.75,
          0.2,
        ),
      );
    case 'troll': {
      const g = withParts(
        humanoid(team, 1, 0x5f6e4c),
        mesh(cyl(0.12, 0.2, 1.4, 8), mat(C.darkWood), 0.45, 0.9, 0.3, 0.5),
        mesh(box(0.7, 0.18, 0.3), mat(team), 0, 1.15, 0),
      );
      g.scale.set(2.2, 1.8, 2.2);
      return g;
    }
    case 'ram': {
      const g = new Group();
      g.add(mesh(box(1.8, 0.25, 3.2), mat(C.wood), 0, 0.55, 0));
      g.add(mesh(cyl(0.28, 0.28, 3.8, 10), mat(C.darkWood), 0, 1.1, 0.3, Math.PI / 2));
      g.add(mesh(cone(0.34, 0.5, 10), mat(C.iron, { metalness: 0.5 }), 0, 1.1, 2.45, Math.PI / 2));
      g.add(mesh(box(2.0, 0.12, 3.4), mat(team), 0, 2.2, 0, 0, 0, 0));
      for (const [x, z] of [
        [-0.95, -1.1],
        [0.95, -1.1],
        [-0.95, 1.1],
        [0.95, 1.1],
      ] as const)
        g.add(mesh(cyl(0.4, 0.4, 0.15, 12), mat(C.darkWood), x, 0.4, z, 0, 0, Math.PI / 2));
      for (const x of [-0.85, 0.85]) g.add(mesh(box(0.12, 1.6, 3.0), mat(C.wood), x, 1.4, 0));
      return g;
    }
    case 'catapult': {
      const g = new Group();
      g.add(mesh(box(2.2, 0.3, 3.0), mat(C.wood), 0, 0.6, 0));
      for (const x of [-0.8, 0.8]) g.add(mesh(box(0.2, 1.6, 0.2), mat(C.wood), x, 1.4, 0));
      const arm = mesh(box(0.18, 0.18, 3.4), mat(C.darkWood), 0, 2.0, -0.4, -0.6);
      g.add(arm);
      g.add(mesh(cyl(0.35, 0.25, 0.3, 10), mat(team), 0, 2.85, -1.75));
      for (const [x, z] of [
        [-1.15, -1],
        [1.15, -1],
        [-1.15, 1],
        [1.15, 1],
      ] as const)
        g.add(mesh(cyl(0.42, 0.42, 0.15, 12), mat(C.darkWood), x, 0.42, z, 0, 0, Math.PI / 2));
      return g;
    }
    case 'siegeTower': {
      const g = new Group();
      g.add(mesh(box(3.6, 9.0, 3.6), mat(C.wood), 0, 4.8, 0));
      g.add(mesh(box(3.8, 0.4, 3.8), mat(team), 0, 9.4, 0));
      g.add(mesh(box(3.0, 0.15, 2.2), mat(C.darkWood), 0, 8.4, 2.6, -0.9));
      for (const [x, z] of [
        [-1.6, -1.4],
        [1.6, -1.4],
        [-1.6, 1.4],
        [1.6, 1.4],
      ] as const)
        g.add(mesh(cyl(0.5, 0.5, 0.2, 12), mat(C.darkWood), x, 0.5, z, 0, 0, Math.PI / 2));
      return g;
    }
    default:
      return humanoid(team);
  }
}

function heroPlaceholder(cls: string, team: number): Object3D {
  const g = humanoid(team, 1.12);
  switch (cls) {
    case 'knight':
      withParts(
        g,
        mesh(box(0.42, 0.36, 0.42), mat(C.steel, { metalness: 0.7, roughness: 0.3 }), 0, 1.66, 0),
        mesh(box(0.09, 1.4, 0.05), mat(C.steel, { metalness: 0.7 }), 0.4, 1.05, 0.3),
        mesh(box(0.55, 0.75, 0.08), mat(team), -0.4, 1.0, 0.25),
      );
      break;
    case 'archer':
      withParts(
        g,
        mesh(torus(0.8, 0.035), mat(C.wood), -0.35, 1.1, 0.15, 0, Math.PI / 2, Math.PI / 2),
        mesh(cone(0.22, 0.35), mat(C.cloth), 0, 1.85, 0),
      );
      break;
    case 'mage':
      withParts(
        g,
        mesh(cone(0.32, 0.7, 10), mat(0x3b2d6b), 0, 2.05, 0),
        mesh(cyl(0.03, 0.03, 1.9, 6), mat(C.darkWood), 0.38, 0.95, 0.15),
        mesh(
          geo('octa0.16', () => new OctahedronGeometry(0.16)),
          mat(C.magic, { emissive: C.magic, emissiveIntensity: 2 }),
          0.38,
          1.98,
          0.15,
        ),
      );
      break;
    case 'thief':
      withParts(
        g,
        mesh(cone(0.27, 0.5), mat(0x222222), 0, 1.9, -0.02),
        mesh(box(0.05, 0.4, 0.03), mat(C.steel), 0.35, 0.95, 0.3),
        mesh(box(0.05, 0.4, 0.03), mat(C.steel), -0.35, 0.95, 0.3),
      );
      break;
    default:
      break;
  }
  // Team-coloured ground ring under heroes (§11.3 readability).
  const ring = mesh(
    geo('heroRing', () => new RingGeometry(0.75, 0.95, 28)),
    mat(team, { emissive: team, emissiveIntensity: 0.8 }),
    0,
    0.05,
    0,
    -Math.PI / 2,
  );
  ring.castShadow = false;
  g.add(ring);
  return g;
}

// ------------------------------------------------------------------ structures

/** Wall-like box with crenels on top and a team band on the faces; `color` = masonry. */
function wallBox(ctx: AssetCtx, color: number, trim = true): Group {
  const g = new Group();
  g.add(mesh(box(ctx.w, ctx.h, ctx.d), mat(color), 0, ctx.h / 2, 0));
  // Crenels along the long axis.
  const long = ctx.w >= ctx.d;
  const len = long ? ctx.w : ctx.d;
  const n = Math.max(1, Math.floor(len / 1.6));
  if (ctx.h >= 2.5) {
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + (len / n) * (i + 0.5);
      g.add(
        mesh(
          box(long ? 0.7 : ctx.w * 0.9, 0.7, long ? ctx.d * 0.9 : 0.7),
          mat(color),
          long ? t : 0,
          ctx.h + 0.35,
          long ? 0 : t,
        ),
      );
    }
  }
  if (trim) g.add(mesh(box(ctx.w + 0.08, 0.45, ctx.d + 0.08), mat(ctx.team), 0, ctx.h * 0.72, 0));
  return g;
}

function gateBox(ctx: AssetCtx, color: number): Group {
  const g = wallBox(ctx, color);
  // Iron bands across the long side.
  const long = ctx.w >= ctx.d;
  for (const k of [0.3, 0.6]) {
    g.add(
      mesh(
        box(long ? ctx.w * 1.02 : ctx.w * 1.04, 0.25, long ? ctx.d * 1.04 : ctx.d * 1.02),
        mat(C.iron, { metalness: 0.5 }),
        0,
        ctx.h * k,
        0,
      ),
    );
  }
  return g;
}

function tower(ctx: AssetCtx, color: number, topColor: number, h: number, top: Mesh[]): Group {
  const r = Math.min(ctx.w, ctx.d) / 2;
  const g = new Group();
  g.add(mesh(cyl(r * 0.85, r, h, 12), mat(color), 0, h / 2, 0));
  g.add(mesh(cyl(r * 1.05, r * 1.05, 0.6, 12), mat(topColor), 0, h + 0.3, 0));
  for (const m of top) g.add(m);
  return g;
}

function trapPlate(ctx: AssetCtx, color: number, extra: Mesh[] = []): Group {
  const g = new Group();
  const plate = mesh(box(ctx.w * 0.95, 0.08, ctx.d * 0.95), mat(color), 0, 0.04, 0);
  plate.castShadow = false;
  g.add(plate);
  for (const m of extra) g.add(m);
  return g;
}

function structurePlaceholder(type: string, ctx: AssetCtx): Object3D {
  const h = ctx.h;
  switch (type) {
    case 'map_wall':
      return wallBox(ctx, C.stone);
    case 'map_wall_weak': {
      const g = wallBox(ctx, C.weakStone);
      // Cracks: a darker inset band marks the weak west wall.
      g.add(mesh(box(ctx.w * 1.02, 0.5, ctx.d * 1.02), mat(0x5a4a38), 0, h * 0.45, 0));
      return g;
    }
    case 'map_inner_wall':
      return wallBox(ctx, C.innerStone);
    case 'map_gate':
      return gateBox(ctx, C.darkWood);
    case 'map_inner_gate':
      return gateBox(ctx, 0x5a3a22);
    case 'gate':
      return gateBox(ctx, C.wood);
    case 'woodWall':
      return wallBox(ctx, C.wood);
    case 'stoneWall':
      return wallBox(ctx, 0xa29e95);
    case 'reinforcementGate': {
      const g = wallBox(ctx, 0x7d7a72);
      g.add(mesh(box(ctx.w * 0.45, h * 0.6, ctx.d * 1.04), mat(C.darkWood), 0, h * 0.3, 0));
      return g;
    }
    case 'core': {
      const g = new Group();
      g.add(mesh(cyl(2.0, 2.3, 1.0, 16), mat(C.innerStone), 0, 0.5, 0));
      const crystal = mesh(
        geo('coreIco', () => new IcosahedronGeometry(1.6, 0)),
        mat(C.core, { emissive: C.core, emissiveIntensity: 2.2, roughness: 0.2 }),
        0,
        3.0,
        0,
      );
      crystal.name = 'coreCrystal';
      g.add(crystal);
      return g;
    }
    case 'arrowTower':
      return tower(ctx, C.stone, ctx.team, h, [
        ...[0, 1, 2, 3].map((i) =>
          mesh(
            box(0.5, 0.7, 0.5),
            mat(C.stone),
            Math.cos((i * Math.PI) / 2) * 1.2,
            h + 0.95,
            Math.sin((i * Math.PI) / 2) * 1.2,
          ),
        ),
      ]);
    case 'ballista':
      return tower(ctx, C.wood, ctx.team, h, [
        mesh(box(2.6, 0.15, 0.2), mat(C.darkWood), 0, h + 0.9, 0.3),
        mesh(box(0.25, 0.25, 2.2), mat(C.darkWood), 0, h + 0.9, 0),
      ]);
    case 'magicTower':
      return tower(ctx, 0x6d6680, ctx.team, h, [
        mesh(
          sphere(0.7, 12),
          mat(C.magic, { emissive: C.magic, emissiveIntensity: 2 }),
          0,
          h + 1.3,
          0,
        ),
      ]);
    case 'listeningPost':
      return tower(ctx, C.wood, ctx.team, h, [
        mesh(cone(0.5, 1.2, 10), mat(C.gold, { metalness: 0.6 }), 0, h + 1.0, 0, Math.PI / 2),
      ]);
    case 'spikes':
      return trapPlate(
        ctx,
        C.darkWood,
        [-0.5, 0.5].flatMap((x) =>
          [-0.5, 0.5].map((z) => mesh(cone(0.15, 0.6, 6), mat(C.steel), x, 0.35, z)),
        ),
      );
    case 'burningOil':
      return trapPlate(ctx, C.iron, [
        mesh(cyl(0.45, 0.35, 0.6, 10), mat(C.iron, { metalness: 0.5 }), 0, 0.35, 0),
        mesh(
          cyl(0.4, 0.4, 0.05, 10),
          mat(C.fire, { emissive: C.fire, emissiveIntensity: 1.5 }),
          0,
          0.66,
          0,
        ),
      ]);
    case 'iceRune':
      return trapPlate(ctx, 0x2a3a48, [
        mesh(
          cyl(0.7, 0.7, 0.06, 6),
          mat(C.ice, { emissive: C.ice, emissiveIntensity: 1.2 }),
          0,
          0.1,
          0,
        ),
      ]);
    case 'trapdoor':
      return trapPlate(ctx, 0x1d1712, [
        mesh(box(ctx.w * 0.7, 0.1, ctx.d * 0.7), mat(C.wood), 0, 0.09, 0),
      ]);
    case 'barricade': {
      // v1.1 §6: low timber barrier with crossed stakes in a destroyed gate's gap.
      const g = wallBox({ ...ctx, h: 3 }, C.darkWood);
      for (const s of [-1, 1]) {
        g.add(mesh(box(0.25, 3.6, 0.25), mat(C.wood), s * ctx.w * 0.25, 1.6, 0, 0, 0, s * 0.6));
      }
      return g;
    }
    case 'ladder': {
      const g = new Group();
      const len = 9.5;
      for (const x of [-0.35, 0.35]) g.add(mesh(box(0.1, len, 0.1), mat(C.wood), x, len / 2, 0));
      for (let i = 1; i < 9; i++) g.add(mesh(box(0.7, 0.06, 0.06), mat(C.rope), 0, i, 0));
      g.add(mesh(box(0.8, 0.2, 0.2), mat(ctx.team), 0, len, 0));
      g.rotation.x = 0.35;
      return g;
    }
    default: {
      const look = BUILDING_LOOK[type];
      return look ? buildingBox(ctx, look, type) : wallBox(ctx, C.stone);
    }
  }
}

/** v1.1 buildings: wall colour, roof colour, accent colour (distinct per type). */
const BUILDING_LOOK: Record<string, [number, number, number]> = {
  supplyCamp: [0x9a8460, 0x6b4a2a, 0xc9a24a],
  lumberCamp: [0x7a5a38, 0x3f5a2a, 0x8b6a3e],
  treasury: [0x8d8a83, 0x4a4a62, 0xd4a53a],
  market: [0xa88a5a, 0xa23a32, 0xe0c060],
  warCamp: [0x6e5a44, 0x4b3a2a, 0xa23a32],
  armory: [0x77736c, 0x3b3f46, 0xb9c1c9],
  archeryRange: [0x7d6a4a, 0x5a3f22, 0xe8e4da],
  siegeWorkshop: [0x7a5a38, 0x4b3220, 0x6c727a],
  greatWorkshop: [0x6e6a64, 0x2f2f3a, 0xd4a53a],
  sappersLodge: [0x5a4a38, 0x3a3026, 0xb85a22],
  shrine: [0xcfc8e0, 0x3b2d6b, 0x8a6fe0],
  guardhouse: [0x8d8a83, 0x5a3a22, 0x4a6fa5],
  barracks: [0x8a7a66, 0x6a3a2a, 0x4a6fa5],
  chapel: [0xdad4c6, 0x4a5a7a, 0xd4a53a],
  forge: [0x6a6660, 0x2a2826, 0xe06a1c],
  mageTower: [0x5e5a78, 0x3b2d6b, 0x66ccff],
  listeningStation: [0x6a7a62, 0x3a4a32, 0x9ad0b0],
  watchTower: [0x7a5a38, 0x4b3220, 0xa23a32],
  championTent: [0x8a3a32, 0x4b1f1a, 0xd4a53a],
  heroHall: [0x9a948a, 0x2f3f6a, 0xd4a53a],
};

/** Distinct silhouette pieces per building type (C4-4): every building reads differently. */
const BUILDING_FEATURE: Record<string, (g: Group, w: number, d: number, h: number) => void> = {
  supplyCamp: (g, w, d, h) => {
    g.add(mesh(cone(w * 0.32, 2.6, 6), mat(0xc9b88a), -w * 0.18, h + 1.7, 0));
    for (let i = 0; i < 3; i++)
      g.add(mesh(box(0.9, 0.9, 0.9), mat(0x8b6a3e), w * 0.3, 0.45 + i * 0.9, (i - 1) * 1.1));
  },
  lumberCamp: (g, w, d, h) => {
    for (let i = 0; i < 4; i++)
      g.add(
        mesh(
          cyl(0.35, 0.35, w * 0.8, 8),
          mat(0x7a5a38),
          0,
          0.4 + (i % 2) * 0.7,
          -d * 0.55 + i * 0.01,
          0,
          0,
          Math.PI / 2,
        ),
      );
    g.add(mesh(box(0.2, 2.4, 0.2), mat(0xb8c0c8), w * 0.4, h + 1.4, 0));
  },
  treasury: (g, w, d, h) => {
    g.add(mesh(cyl(w * 0.3, w * 0.38, 1.6, 12), mat(0xd4a53a), 0, h + 1.2, 0));
    g.add(mesh(sphere(0.6), mat(0xe8c860), 0, h + 2.4, 0));
  },
  market: (g, w, d, h) => {
    for (const x of [-1, 1])
      g.add(
        mesh(
          box(w * 0.4, 0.15, d * 0.8),
          mat(x > 0 ? 0xe8e4da : 0xa23a32),
          x * w * 0.25,
          h + 0.9,
          0,
          0,
          0,
          x * 0.25,
        ),
      );
    g.add(mesh(box(w * 0.7, 0.8, 0.8), mat(0x7a5a38), 0, 0.4, d * 0.6));
  },
  warCamp: (g, w, d, h) => {
    g.add(mesh(box(0.2, 5, 0.2), mat(0x4b3a2a), w * 0.35, h + 2.5, w * 0.35));
    g.add(mesh(box(2.2, 1.4, 0.1), mat(0xa23a32), w * 0.35 + 1.1, h + 4.3, w * 0.35));
  },
  armory: (g, w, d, h) => {
    for (const x of [-1, 0, 1])
      g.add(mesh(box(0.12, 2.2, 0.12), mat(0xb9c1c9), x * 0.9, h + 1.3, 0.5));
    g.add(mesh(cyl(0.9, 0.9, 0.2, 10), mat(0x3b3f46), 0, h + 1.2, -0.8, Math.PI / 2));
  },
  archeryRange: (g, _w, d) => {
    g.add(mesh(cyl(0.9, 0.9, 0.2, 14), mat(0xe8e4da), 0, 1.6, d * 0.62, Math.PI / 2));
    g.add(mesh(cyl(0.45, 0.45, 0.22, 14), mat(0xa23a32), 0, 1.6, d * 0.62 + 0.02, Math.PI / 2));
    g.add(mesh(box(0.15, 1.6, 0.15), mat(0x5a3f22), 0, 0.8, d * 0.6));
  },
  siegeWorkshop: (g, w, d, h) => {
    g.add(mesh(box(0.3, 4, 0.3), mat(0x6c727a), w * 0.3, h + 2.4, 0));
    g.add(mesh(box(3.6, 0.3, 0.3), mat(0x6c727a), w * 0.3 - 1.4, h + 4.3, 0, 0, 0, 0.35));
  },
  greatWorkshop: (g, w, d, h) => {
    for (const x of [-1, 1])
      g.add(mesh(cyl(0.7, 0.9, 3.2, 8), mat(0x3a3a46), x * w * 0.3, h + 2, x * d * 0.3));
    g.add(mesh(box(1.2, 4.4, 1.2), mat(0xd4a53a), 0, h + 2.6, 0));
  },
  sappersLodge: (g, w, d, h) => {
    g.add(mesh(box(w * 0.5, 1.2, 1.2), mat(0x3a3026), 0, 0.6, d * 0.6));
    g.add(mesh(cyl(0.12, 0.12, 2, 6), mat(0xb85a22), 0.9, h + 1.4, 0, 0, 0, 0.5));
  },
  shrine: (g, w, d, h) => {
    g.add(mesh(cone(w * 0.3, 4.2, 4), mat(0xcfc8e0), 0, h + 3, 0));
    g.add(mesh(octa(0.8), mat(0x8a6fe0), 0, h + 5.6, 0));
  },
  guardhouse: (g, w, d, h) => {
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const)
      g.add(
        mesh(box(0.7, 0.9, 0.7), mat(0x8d8a83), (x * (w - 0.8)) / 2, h + 1, (z * (d - 0.8)) / 2),
      );
  },
  barracks: (g, w, d, h) => {
    g.add(mesh(box(w * 0.7, 0.2, 0.2), mat(0x6a3a2a), 0, h + 1, d * 0.55));
    for (const x of [-1, 1])
      g.add(mesh(box(0.12, 1.8, 0.12), mat(0xb9c1c9), x * 1.2, 0.9, d * 0.62, 0, 0, x * 0.4));
  },
  chapel: (g, w, d, h) => {
    g.add(mesh(box(1.4, 2.4, 1.4), mat(0xdad4c6), 0, h + 1.6, 0));
    g.add(mesh(cone(1.1, 1.8, 4), mat(0x4a5a7a), 0, h + 3.7, 0));
    g.add(mesh(box(0.15, 1, 0.15), mat(0xd4a53a), 0, h + 5, 0));
  },
  forge: (g, w, d, h) => {
    g.add(mesh(cyl(0.7, 0.9, 3.4, 8), mat(0x2a2826), w * 0.28, h + 2, 0));
    g.add(mesh(sphere(0.55), mat(0xe06a1c), w * 0.28, h + 3.9, 0));
    g.add(mesh(box(1.4, 0.8, 0.8), mat(0x4a4e55), -w * 0.3, 0.4, d * 0.62));
  },
  mageTower: (g, w, d, h) => {
    g.add(mesh(cyl(0.9, 1.2, 4.2, 8), mat(0x5e5a78), 0, h + 2.4, 0));
    g.add(mesh(octa(1.0), mat(0x66ccff), 0, h + 5.6, 0));
  },
  listeningStation: (g, w, d, h) => {
    g.add(mesh(cyl(0.1, 0.1, 3, 6), mat(0x6a7a62), 0, h + 1.9, 0));
    g.add(mesh(cyl(1.3, 0.2, 0.7, 12), mat(0x9ad0b0), 0, h + 3.6, 0));
  },
  watchTower: (g, w, d, h) => {
    g.add(mesh(cone(w * 0.75, 1.4, 4), mat(0x4b3220), 0, h + 1.1, 0, 0, Math.PI / 4));
  },
};

function buildingBox(
  ctx: AssetCtx,
  [wall, roof, accent]: [number, number, number],
  type: string,
): Group {
  const g = new Group();
  const h = ctx.h;
  BUILDING_FEATURE[type]?.(g, ctx.w, ctx.d, h);
  g.add(mesh(box(ctx.w - 0.4, h, ctx.d - 0.4), mat(wall), 0, h / 2, 0));
  g.add(mesh(box(ctx.w, 0.4, ctx.d), mat(roof), 0, h + 0.2, 0));
  g.add(mesh(box(ctx.w * 0.3, 0.8, ctx.d * 0.3), mat(accent), 0, h + 0.8, 0));
  g.add(mesh(box(ctx.w - 0.3, 0.12, ctx.d - 0.3), mat(ctx.team), 0, h - 0.3, 0));
  return g;
}

// ------------------------------------------------------------------ projectiles, areas

function projectilePlaceholder(type: string): Object3D {
  switch (type) {
    case 'arrow':
      return mesh(cyl(0.025, 0.025, 0.9, 4), mat(C.wood), 0, 0, 0, Math.PI / 2);
    case 'bolt':
      return mesh(cyl(0.05, 0.05, 1.2, 5), mat(C.iron), 0, 0, 0, Math.PI / 2);
    case 'stone':
      return mesh(
        geo('stoneIco', () => new IcosahedronGeometry(0.45, 0)),
        mat(0x6b665e),
      );
    case 'magic':
      return mesh(sphere(0.3, 8), mat(C.magic, { emissive: C.magic, emissiveIntensity: 3 }));
    default:
      return mesh(sphere(0.2, 6), mat(0xffffff));
  }
}

const AREA_STYLE: Record<string, { color: number; r: number }> = {
  fireRain: { color: C.fire, r: 8 },
  oil: { color: 0xff4400, r: 4 },
  arrowRain: { color: 0xd8c27a, r: 6 },
  meteor: { color: 0xff3300, r: 5 },
  charge: { color: 0xffe08a, r: 2 },
};

function areaPlaceholder(kind: string): Object3D {
  const s = AREA_STYLE[kind] ?? { color: 0xffffff, r: 3 };
  const m = mesh(
    geo(`areaDisc${s.r}`, () => new CylinderGeometry(s.r, s.r, 0.3, 32, 1, true)),
    mat(s.color, { emissive: s.color, emissiveIntensity: 1.2, opacity: 0.45 }),
    0,
    0.15,
    0,
  );
  m.castShadow = false;
  return m;
}

// ------------------------------------------------------------------ registry

const KIND_PREFIX: Record<ViewKind, string> = {
  Unit: 'unit',
  Hero: 'hero',
  Structure: 'struct',
  Projectile: 'proj',
  AreaEffect: 'area',
};

export function assetIdFor(e: Pick<ViewEntity, 'kind' | 'type'>): string {
  return `${KIND_PREFIX[e.kind]}.${e.type}`;
}

function entry(id: string, build: (ctx: AssetCtx) => Object3D): AssetEntry {
  return { id, source: 'placeholder', build };
}

const REGISTRY = new Map<string, AssetEntry>();
for (const t of UNIT_TYPES)
  REGISTRY.set(
    `unit.${t}`,
    entry(`unit.${t}`, (c) => unitPlaceholder(t, c.team)),
  );
for (const c of HERO_CLASSES)
  REGISTRY.set(
    `hero.${c}`,
    entry(`hero.${c}`, (x) => {
      const g = heroPlaceholder(c, x.team);
      // Skin cosmetic: a tinted mantle over the shoulders.
      if (x.skin !== undefined) g.add(mesh(box(0.78, 0.2, 0.52), mat(x.skin), 0, 1.5, 0));
      return g;
    }),
  );
for (const t of Object.keys(STRUCTURE_STATS))
  REGISTRY.set(
    `struct.${t}`,
    entry(`struct.${t}`, (c) => {
      const g = structurePlaceholder(t, c);
      if (c.masonry !== undefined && MASONRY_TYPES.has(t)) tintMasonry(g, c.team, c.masonry);
      return g;
    }),
  );
for (const t of ['arrow', 'bolt', 'stone', 'magic'])
  REGISTRY.set(
    `proj.${t}`,
    entry(`proj.${t}`, () => projectilePlaceholder(t)),
  );
for (const k of Object.keys(AREA_STYLE))
  REGISTRY.set(
    `area.${k}`,
    entry(`area.${k}`, () => areaPlaceholder(k)),
  );

export const AssetRegistry = {
  ids(): string[] {
    return [...REGISTRY.keys()];
  },
  has(id: string): boolean {
    return REGISTRY.has(id);
  },
  get(id: string): AssetEntry | undefined {
    return REGISTRY.get(id);
  },
  /**
   * Builds an instance: the loaded GLB model when there is one (P12), else the placeholder;
   * unknown IDs fall back to a magenta box so gaps are visible.
   */
  create(id: string, ctx: AssetCtx): Object3D {
    const type = id.slice(id.indexOf('.') + 1);
    const masonry = MASONRY_TYPES.has(type) ? ctx.masonry : undefined;
    const model = createModelObject(id, { ...ctx, masonry });
    if (model) return model;
    const e = REGISTRY.get(id);
    if (e) return e.build(ctx);
    return mesh(box(1, 1, 1), mat(0xff00ff), 0, 0.5, 0);
  },
};
