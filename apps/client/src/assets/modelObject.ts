/**
 * Builds renderable objects from loaded GLB models (P12-3..5): team colours and cosmetic skins
 * as material variants, footprint fitting for castle pieces, and the rigs that map snapshot
 * state (`state`, `flags`, damage stage) to animation clips, damage-stage nodes and moving
 * parts. Returns null when the model is not loaded so the caller can use the placeholder.
 */
import {
  AnimationMixer,
  Color,
  LoopOnce,
  LoopRepeat,
  Quaternion,
  Vector3,
  type Bone,
  Mesh,
  Box3,
  MeshStandardMaterial,
  BoxGeometry,
  Group,
  MeshBasicMaterial,
  RingGeometry,
  DoubleSide,
  type AnimationAction,
  type Material,
  type Object3D,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PHYSICS, RENDER, UnitState, ViewFlag, type ViewEntity } from '@siege/shared';
import { wallExtent } from '../render/world/wallFit';
import { boneMapFor } from './boneMap';
import { patchMasonry } from '../render/worldTextures';
import { getModel, type ModelSource } from './models';

export interface ModelCtx {
  team: number;
  w: number;
  d: number;
  h: number;
  /** Footprint is turned a quarter (structure yaw is 90° / 270°). */
  quarter?: boolean;
  /** Map walls / gates: yaw that turns the model's +Z face outward (`render/world/wallFit`). */
  facing?: number;
  skin?: number;
  masonry?: number;
}

/** Everything a rig needs from one frame of `EntityRenderer.sync`. */
export interface RigFrame {
  e: Pick<ViewEntity, 'kind' | 'type' | 'state' | 'flags' | 'hp' | 'maxHp'>;
  dt: number;
  now: number;
  /** Distance moved since the previous frame (m) and the speed (m/s). */
  moved: number;
  speed: number;
  /** Seconds since the entity last lost HP. */
  hitAgo: number;
}

export interface Rig {
  update(f: RigFrame): void;
  /** Death fallback: plays the clip once (entities leave the snapshot when they die). */
  die?(): void;
  tick?(dt: number): void;
  /** Hit stagger / knockback stumble in world direction (dx, dz); strength 1 = a normal hit. */
  stagger?(dirX: number, dirZ: number, kind: 'hit' | 'knockback'): void;
  /** K6: one attack clip stretched over `seconds` (wind-up + backswing), started by the sim's attackStart. */
  swing?(seconds: number, type: string): void;
}

export const RUN_SPEED = 4;
export const HIT_SECONDS = 0.35;

const RANGED = new Set(['archer', 'crossbowman', 'sniper']);
const CASTERS = new Set(['priest']);

/** Clip for a humanoid from the snapshot state (unit-tested). */
export function pickClip(
  kind: 'Unit' | 'Hero',
  type: string,
  f: { state: number; flags: number; speed: number; hitAgo: number },
  has: (name: string) => boolean,
): string {
  let clip: string;
  if (f.state === UnitState.CLIMBING) clip = 'climb';
  else if (f.hitAgo < HIT_SECONDS) clip = 'hit';
  else if (f.flags & ViewFlag.STUNNED) clip = 'idle';
  else if (f.state === UnitState.ATTACKING) {
    const ranged = kind === 'Hero' ? type === 'archer' : RANGED.has(type);
    const cast = kind === 'Hero' ? type === 'mage' : CASTERS.has(type);
    clip = cast ? 'cast' : ranged ? 'attack_ranged' : 'attack_melee';
  } else if (f.state === UnitState.HOLD) clip = type === 'shieldbearer' ? 'block' : 'idle';
  else if (f.speed > 0.25) {
    if (type === 'ladderBearer') clip = 'carry';
    else clip = f.speed > RUN_SPEED ? 'run' : 'walk';
  } else clip = 'idle';
  return has(clip) ? clip : 'idle';
}

// ------------------------------------------------------------------ material variants

const variants = new Map<string, Material>();

/** Disposes every cached material variant (end of a match view). */
export function disposeModelCaches(): void {
  for (const m of variants.values()) m.dispose();
  variants.clear();
}

const CREAM = 0xe8e4da;

function teamRingMaterial(team: number): Material {
  const key = `ring|${team}`;
  let m = variants.get(key);
  if (!m) {
    m = new MeshBasicMaterial({ color: team, side: DoubleSide, transparent: true, opacity: 0.85 });
    variants.set(key, m);
  }
  return m;
}

function lerpHex(a: number, b: number, t: number): number {
  return new Color(a).lerp(new Color(b), t).getHex();
}

function variantOf(src: Material, ctx: Pick<ModelCtx, 'team' | 'skin' | 'masonry'>): Material {
  const name = src.name;
  let color: number | null = null;
  if (name === 'team_primary') color = ctx.team;
  else if (name === 'team_trim') color = lerpHex(ctx.team, CREAM, 0.45);
  else if (name === 'cloth' && ctx.skin !== undefined) color = lerpHex(0xffffff, ctx.skin, 0.8);
  else if (name === 'body' && ctx.skin !== undefined) color = lerpHex(0xffffff, ctx.skin, 0.3);
  else if (name === 'team_body')
    color = lerpHex(0xffffff, ctx.skin ?? ctx.team, ctx.skin !== undefined ? 0.3 : 0.18);
  else if (name === 'body' && ctx.masonry !== undefined)
    color = lerpHex(0xffffff, ctx.masonry, 0.5);
  // Always a per-match clone (never the store's shared material): fog patches attach to it.
  const key = `${src.uuid}|${color ?? 'plain'}`;
  let v = variants.get(key);
  if (!v) {
    v = src.clone();
    const c = (v as MeshStandardMaterial).color;
    // Textured pack bodies keep their own base factor (e.g. the green troll): multiply.
    if (color !== null && name === 'team_body') c.multiply(new Color(color));
    else if (color !== null) c.setHex(color);
    // Generated masonry / timber: world-space stone and plank texture detail.
    if (name === 'body' && (v as MeshStandardMaterial).vertexColors)
      patchMasonry(v as MeshStandardMaterial);
    variants.set(key, v);
  }
  return v;
}

/** Applies team / skin / masonry variants and shadow flags to every mesh below `root`. */
export function applyVariants(root: Object3D, ctx: Pick<ModelCtx, 'team' | 'skin' | 'masonry'>) {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.material = variantOf(o.material as Material, ctx);
    const glow = (o.material as Material).name.startsWith('glow_');
    o.castShadow = !glow;
    o.receiveShadow = true;
    if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) o.frustumCulled = false;
  });
}

// ------------------------------------------------------------------ rigs

const _sq = new Quaternion();
const _sq2 = new Quaternion();
const _sv = new Vector3();

class HumanoidRig implements Rig {
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private current: AnimationAction | null = null;
  private currentName = '';
  private readonly spine: Bone | null;
  private readonly head: Bone | null;
  private readonly arms: (Bone | null)[];
  /** Rig without a climb clip: walk + arms raised in code (climbOverlay). */
  private climbing = false;
  /** Active stagger: start / duration (s of `clock`), peak angle and lean axis in world XZ. */
  private stag: { t0: number; dur: number; angle: number; dx: number; dz: number } | null = null;
  private clock = 0;
  private stumbleUntil = 0;
  private lastStagger = -1;
  /** K6: end of the running swing (s of `clock`) and whether attack clips follow events. */
  private swingUntil = 0;
  private eventDriven = false;

  constructor(
    private readonly root: Object3D,
    src: ModelSource,
    private readonly kind: 'Unit' | 'Hero',
  ) {
    this.mixer = new AnimationMixer(root);
    const bm = boneMapFor(root);
    this.spine = (root.getObjectByName(bm.spine) as Bone | undefined) ?? null;
    this.head = (root.getObjectByName(bm.head) as Bone | undefined) ?? null;
    this.arms = [bm.upperArm_L, bm.upperArm_R].map(
      (n) => (root.getObjectByName(n) as Bone | undefined) ?? null,
    );
    for (const c of src.clips) {
      const a = this.mixer.clipAction(c);
      if (c.name === 'hit' || c.name === 'death_fallback') {
        a.setLoop(LoopOnce, 1);
        a.clampWhenFinished = true;
      } else a.setLoop(LoopRepeat, Infinity);
      this.actions.set(c.name, a);
    }
    this.play('idle');
    // Desynchronise neighbours.
    this.mixer.setTime(Math.random() * 2);
  }

  private play(name: string): void {
    if (name === this.currentName) return;
    const next = this.actions.get(name);
    if (!next) return;
    next.timeScale = 1;
    next.reset().play();
    if (this.current) next.crossFadeFrom(this.current, 0.15, false);
    this.current = next;
    this.currentName = name;
  }

  update(f: RigFrame): void {
    this.clock += f.dt;
    const hitAgo = this.clock < this.stumbleUntil ? 0 : f.hitAgo;
    // K6: once attacks arrive as events, the attack clip plays only inside a swing.
    const state =
      this.eventDriven && f.e.state === UnitState.ATTACKING ? UnitState.IDLE : f.e.state;
    let name = pickClip(this.kind, f.e.type as string, { ...f.e, ...f, state, hitAgo }, (n) =>
      this.actions.has(n),
    );
    if (this.clock < this.swingUntil && hitAgo >= HIT_SECONDS && state !== UnitState.CLIMBING)
      name = this.currentName;
    // A 'hit' that already played must not restart every frame: it only enters once per hit.
    this.climbing = f.e.state === UnitState.CLIMBING && !this.actions.has('climb');
    this.play(this.climbing ? 'walk' : name);
    this.mixer.update(f.dt);
    if (this.climbing) this.climbOverlay();
    this.applyStagger();
  }

  swing(seconds: number, type: string): void {
    if (this.kind !== 'Unit') return;
    const name = pickClip(
      this.kind,
      type,
      { state: UnitState.ATTACKING, flags: 0, speed: 0, hitAgo: Infinity },
      (n) => this.actions.has(n),
    );
    const a = this.actions.get(name);
    if (!a || name === 'idle') return;
    this.eventDriven = true;
    a.setLoop(LoopOnce, 1);
    a.clampWhenFinished = false;
    a.timeScale = a.getClip().duration / Math.max(0.05, seconds);
    a.reset().play();
    if (this.current && this.current !== a) a.crossFadeFrom(this.current, 0.05, false);
    this.current = a;
    this.currentName = name;
    this.swingUntil = this.clock + seconds;
  }

  stagger(dirX: number, dirZ: number, kind: 'hit' | 'knockback'): void {
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) return;
    const knock = kind === 'knockback';
    // Hits do not stack faster than the cooldown; knockbacks always play.
    if (!knock && this.clock - this.lastStagger < PHYSICS.staggerCooldown) return;
    this.lastStagger = this.clock;
    const dur = knock ? PHYSICS.knockbackSeconds : PHYSICS.staggerSeconds;
    if (knock) this.stumbleUntil = this.clock + dur;
    this.stag = {
      t0: this.clock,
      dur,
      angle: knock ? PHYSICS.knockbackAngle : PHYSICS.staggerAngle,
      dx: dirX / len,
      dz: dirZ / len,
    };
  }

  /** Code-authored climb for rigs without the clip: both arms reach up, alternating. */
  private climbOverlay(): void {
    // Rotation about the character's right axis (model-local +X), applied in each bone's frame.
    this.root.updateMatrixWorld(true);
    const rootQ = this.root.getWorldQuaternion(_sq);
    this.arms.forEach((b, i) => {
      if (!b?.parent) return;
      const swing = Math.sin(this.clock * 6 + i * Math.PI) * 0.35;
      const axisW = _sv.set(1, 0, 0).applyQuaternion(rootQ);
      const pq = b.parent.getWorldQuaternion(_sq2).invert();
      axisW.applyQuaternion(pq).normalize();
      b.quaternion.premultiply(new Quaternion().setFromAxisAngle(axisW, -2.4 + swing));
    });
  }

  /** Additive pose offset on spine and head: lean in the hit direction and spring back. */
  private applyStagger(): void {
    const s = this.stag;
    if (!s) return;
    const t = (this.clock - s.t0) / s.dur;
    if (t >= 1) {
      this.stag = null;
      return;
    }
    const k = Math.sin(Math.PI * t) * (1 - t * 0.3);
    // World direction → the model's local frame.
    const q = this.root.getWorldQuaternion(_sq).invert();
    _sv.set(s.dx, 0, s.dz).applyQuaternion(q);
    // Lean toward the local direction: axis = up × dir.
    _sv.set(_sv.z, 0, -_sv.x).normalize();
    if (this.spine) this.spine.quaternion.multiply(_sq2.setFromAxisAngle(_sv, s.angle * k * 0.7));
    if (this.head) this.head.quaternion.multiply(_sq2.setFromAxisAngle(_sv, s.angle * k * 0.5));
  }

  die(): void {
    this.play('death_fallback');
  }

  tick(dt: number): void {
    this.mixer.update(dt);
  }
}

class SiegeRig implements Rig {
  private readonly wheels: Object3D[] = [];
  private readonly log: Object3D | null;
  private readonly arm: Object3D | null;
  private readonly logZ: number;
  private readonly armX: number;
  private spin = 0;

  constructor(root: Object3D) {
    for (let i = 0; i < 8; i++) {
      const w = root.getObjectByName(`wheel_${i}`);
      if (w) this.wheels.push(w);
    }
    this.log = root.getObjectByName('ram_log') ?? null;
    this.arm = root.getObjectByName('arm') ?? null;
    this.logZ = this.log?.position.z ?? 0;
    this.armX = this.arm?.rotation.x ?? 0;
  }

  update(f: RigFrame): void {
    this.spin += f.moved / 0.55;
    for (const w of this.wheels) w.rotation.x = this.spin;
    const attacking = f.e.state === UnitState.ATTACKING;
    if (this.log) {
      const k = attacking ? 0.5 + 0.5 * Math.sin(f.now * 0.006) : 0;
      this.log.position.z = this.logZ + k * 0.9;
    }
    if (this.arm) {
      let a = 0;
      if (attacking) {
        const p = (f.now / 3000) % 1;
        a = p < 0.12 ? -1.2 * (1 - p / 0.12) + 0.6 * (p / 0.12) : 0.6 * (1 - (p - 0.12) / 0.88);
        a = Math.max(-1.2, Math.min(0.6, a)) - 0.6;
      }
      this.arm.rotation.x = this.armX + a;
    }
  }
}

/** Height scale per structure damage stage for models without stage nodes. */
const STAGE_SCALE = [1, 0.86, 0.68];
const RUBBLE_SCALE = 0.14;

class StructureRig implements Rig {
  private readonly stages: (Object3D | null)[];
  private readonly rubble: Object3D | null;
  private readonly doorOpen: Object3D | null;
  private readonly doorClosed: Object3D | null;
  private readonly portUp: Object3D | null;
  private readonly portDown: Object3D | null;
  private readonly crystal: Object3D | null;
  private readonly orb: Object3D | null;
  private readonly crystalY: number;
  private readonly hasStages: boolean;
  private glowMats: { m: MeshStandardMaterial; base: number }[] | null = null;

  constructor(
    root: Object3D,
    private readonly fit: Object3D,
  ) {
    const by = (n: string): Object3D | null => root.getObjectByName(n) ?? null;
    this.stages = [by('stage_0'), by('stage_1'), by('stage_2')];
    this.hasStages = this.stages[0] !== null;
    this.rubble = by('rubble');
    this.doorOpen = by('door_open');
    this.doorClosed = by('door_closed');
    this.portUp = by('portcullis_up');
    this.portDown = by('portcullis_down');
    this.crystal = by('crystal');
    this.orb = by('orb');
    this.crystalY = this.crystal?.position.y ?? 0;
  }

  /** Core crystal glow (P13-5): steady, flickering and dimming below 25 % HP. */
  private flicker(f: RigFrame): void {
    if (!this.glowMats) {
      this.glowMats = [];
      this.crystal!.traverse((o) => {
        const m = (o as Mesh).material as MeshStandardMaterial | undefined;
        if (m && m.emissive) this.glowMats!.push({ m, base: m.emissiveIntensity || 1 });
      });
    }
    const low = f.e.maxHp > 0 && f.e.hp / f.e.maxHp < 0.25;
    const t = f.now * 0.001;
    const k = low
      ? 0.35 +
        0.65 *
          Math.abs(Math.sin(t * 17) * Math.sin(t * 5.3 + 1)) *
          (Math.sin(t * 41) > -0.6 ? 1 : 0.2)
      : 1 + Math.sin(t * 2) * 0.08;
    for (const g of this.glowMats) g.m.emissiveIntensity = g.base * k;
  }

  update(f: RigFrame): void {
    const rubble = (f.e.flags & ViewFlag.RUBBLE) !== 0;
    const stage = Math.min(2, Math.max(0, f.e.state));
    if (this.hasStages) {
      this.stages.forEach((s, i) => {
        if (s) s.visible = !rubble && i === stage;
      });
      if (this.rubble) this.rubble.visible = rubble;
    } else {
      const base = this.fit.userData.baseScaleY as number;
      this.fit.scale.y = base * (rubble ? RUBBLE_SCALE : (STAGE_SCALE[stage] ?? 1));
    }
    const open = (f.e.flags & ViewFlag.OPEN) !== 0;
    const broken = rubble || (this.hasStages && stage >= 2);
    if (this.doorClosed) this.doorClosed.visible = !open && !broken;
    if (this.doorOpen) this.doorOpen.visible = open && !broken;
    if (this.portDown) this.portDown.visible = !open;
    if (this.portUp) this.portUp.visible = open;
    if (this.crystal) {
      this.crystal.rotation.y = f.now * 0.0008;
      this.crystal.position.y = this.crystalY + Math.sin(f.now * 0.002) * 0.25;
      this.flicker(f);
    }
    if (this.orb) this.orb.rotation.y = f.now * 0.002;
  }
}

// ------------------------------------------------------------------ factories

/** Structures fitted to their footprint (non-uniform): wall pieces and gates. */
const WALL_LIKE: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
  'reinforcementGate',
]);

const bodyBoxes = new WeakMap<ModelSource, { min: Vector3; max: Vector3; size: Vector3 }>();

/**
 * Bounds used to fit a structure model: the intact stage (`stage_0`) when the model has damage
 * stages, else the whole model. The rubble pile is wider, deeper and dips below y = 0, so fitting
 * the whole model left walls too thin, shifted sideways and floating with gaps between segments.
 */
export function bodyBounds(src: ModelSource): { min: Vector3; max: Vector3; size: Vector3 } {
  const hit = bodyBoxes.get(src);
  if (hit) return hit;
  const stage = src.scene.getObjectByName('stage_0');
  let out = { min: src.min.clone(), max: src.max.clone(), size: src.size.clone() };
  if (stage) {
    src.scene.updateMatrixWorld(true);
    const bb = new Box3().setFromObject(stage);
    if (!bb.isEmpty()) out = { min: bb.min, max: bb.max, size: bb.getSize(new Vector3()) };
  }
  bodyBoxes.set(src, out);
  return out;
}

/** Places the rest-pose bounding box base centre at the origin and scales it. */
function wrapFit(
  model: Object3D,
  src: Pick<ModelSource, 'min' | 'max'>,
  sx: number,
  sy: number,
  sz: number,
  ry = 0,
) {
  const inner = new Group();
  model.position.set(-(src.min.x + src.max.x) / 2, -src.min.y, -(src.min.z + src.max.z) / 2);
  inner.add(model);
  const fit = new Group();
  fit.add(inner);
  fit.rotation.y = ry;
  fit.scale.set(sx, sy, sz);
  fit.userData.baseScaleY = sy;
  return fit;
}

const ladderMat = new MeshStandardMaterial({ color: 0x7a5230, roughness: 0.9 });
let ladderGeo: BoxGeometry[] | null = null;

function shoulderLadder(): Group {
  ladderGeo ??= [new BoxGeometry(0.06, 0.06, 3), new BoxGeometry(0.5, 0.04, 0.04)];
  const g = new Group();
  g.name = 'ladder';
  for (const x of [-0.22, 0.22]) {
    const r = new Mesh(ladderGeo[0], ladderMat);
    r.position.x = x;
    g.add(r);
  }
  for (let i = 0; i < 7; i++) {
    const r = new Mesh(ladderGeo[1], ladderMat);
    r.position.z = -1.3 + i * 0.43;
    g.add(r);
  }
  g.position.set(0.25, 1.45, -0.2);
  g.rotation.set(0.25, 0, 0.5);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

/** A model object for the asset ID, or null (use the placeholder). */
export function createModelObject(id: string, ctx: ModelCtx): Object3D | null {
  const src = getModel(id);
  if (!src) return null;
  const dot = id.indexOf('.');
  const prefix = id.slice(0, dot);
  const type = id.slice(dot + 1);
  const model = (src.skinned ? cloneSkinned(src.scene) : src.scene.clone(true)) as Object3D;
  applyVariants(model, ctx);
  const out = new Group();
  out.name = id;

  if (prefix === 'unit' || prefix === 'hero') {
    const holder = new Group();
    holder.add(model);
    out.add(holder);
    if (src.skinned && type === 'ladderBearer' && !model.getObjectByName('ladder')) {
      // Pack rigs carry no ladder: a simple wooden ladder over the shoulder.
      holder.add(shoulderLadder());
    }
    if (src.skinned) {
      const kind = prefix === 'hero' ? 'Hero' : 'Unit';
      out.userData.rig = new HumanoidRig(model, src, kind);
      out.userData.model = model;
    } else if (type === 'ram' || type === 'catapult' || type === 'siegeTower') {
      out.userData.rig = new SiegeRig(model);
    }
    // Pack models have no team-coloured slots: mark the team with a flat ring on the ground.
    if (!src.teamTinted) {
      const r = Math.max(src.size.x, src.size.z) * 0.55;
      const ring = new Mesh(new RingGeometry(r * 0.8, r, 24), teamRingMaterial(ctx.team));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      out.add(ring);
    }
    return out;
  }

  if (prefix === 'struct') {
    const body = bodyBounds(src);
    const nw = Math.max(0.01, body.size.x);
    const nd = Math.max(0.01, body.size.z);
    const nh = Math.max(0.01, body.size.y);
    let fit: Group;
    if (WALL_LIKE.has(type) && ctx.facing !== undefined) {
      // Map wall / gate: laid along its ring side, outer face outward, sunk into the ground and
      // slightly overlapping its neighbours so segments read as one continuous wall.
      const { len, thick } = wallExtent(ctx.facing, ctx.w, ctx.d);
      const sink = RENDER.wallSinkM;
      fit = wrapFit(
        model,
        body,
        (len + RENDER.wallOverlapM) / nw,
        (ctx.h + sink) / nh,
        thick / nd,
        ctx.facing,
      );
      fit.position.y = -sink;
    } else if (WALL_LIKE.has(type)) {
      const long = nw >= nd;
      const ctxLong = ctx.w >= ctx.d;
      const square = Math.abs(nw - nd) < 0.1 * Math.max(nw, nd);
      const turn = square ? !!ctx.quarter : long !== ctxLong;
      const w = turn ? ctx.d : ctx.w;
      const d = turn ? ctx.w : ctx.d;
      fit = wrapFit(model, body, w / nw, ctx.h / nh, d / nd, turn ? Math.PI / 2 : 0);
    } else {
      // Buildings (4×4 / 6×6 m): uniform scale so the model's footprint fills the sim footprint.
      const s = Math.min(6, Math.max(0.4, Math.min(ctx.w / nw, ctx.d / nd)));
      fit = wrapFit(model, body, s, s, s);
      // Pack buildings have no team-coloured slots: a flat plinth ring marks the team.
      if (!src.teamTinted) {
        const r = Math.min(ctx.w, ctx.d) / 2;
        const ring = new Mesh(new RingGeometry(r * 0.93, r, 32), teamRingMaterial(ctx.team));
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.04;
        out.add(ring);
      }
    }
    out.add(fit);
    out.userData.rig = new StructureRig(model, fit);
    return out;
  }

  // Projectiles and everything else: native size, origin at the model origin.
  out.add(model);
  return out;
}

/** Fits a static model into a rectangle (bastions, bridge, stairs). */
export function fitStatic(
  id: string,
  w: number,
  d: number,
  h: number | null,
  ctx: Pick<ModelCtx, 'team' | 'masonry'> = { team: 0xe8e4da },
): { obj: Object3D; src: ModelSource } | null {
  const src = getModel(id);
  if (!src) return null;
  const model = src.scene.clone(true);
  applyVariants(model, ctx);
  if (id === 'castle.keep_tower')
    model.traverse((o) => {
      const m = (o as Mesh).material as MeshStandardMaterial | undefined;
      if (m?.name === 'team_primary') patchMasonry(m, true);
    });
  const sx = w / Math.max(0.01, src.size.x);
  const sz = d / Math.max(0.01, src.size.z);
  const sy = h === null ? 1 : h / Math.max(0.01, src.size.y);
  return { obj: wrapFit(model, src, sx, sy, sz), src };
}
