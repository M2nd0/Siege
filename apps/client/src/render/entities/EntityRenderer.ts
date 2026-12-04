/**
 * Draws the entities of the snapshot (TECH_PLAN §11.3): one placeholder per entity from the
 * AssetRegistry, placed at its interpolated pose, team-coloured relative to the viewer (own
 * blue, enemy red), structures sized from the map / footprint data with their damage stage,
 * and HP bars per `hpBarVisible`. Entities that are not in the snapshot are not drawn.
 */
import { SIDE_YAW, wallSide } from '../world/wallFit';
import {
  BoxGeometry,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Camera,
  type Material,
  type Object3D,
  type Scene,
} from 'three';
import {
  CLIENT,
  COMBAT,
  GFX,
  GFX_DEFAULT,
  MOVEMENT,
  STRUCTURE_STATS,
  UNIT_STATS,
  ViewFlag,
  type BuiltMap,
  type HeroClass,
  type MapStructureDef,
  type Side,
  type StructureType,
  type ViewEntity,
} from '@siege/shared';
import { AssetRegistry, assetIdFor, type AssetCtx } from '../../assets/AssetRegistry';
import type { Rig } from '../../assets/modelObject';
import type { InterpolatedEntity } from '../../net/interp';
import { animLod, hpBarVisible } from './hpRules';
import { smoothStep, turnToward, type SmoothState } from './smoothing';
import { applyFlash, clearFlash, disposeFlashVariants, type FlashStore } from './hitFlash';
import { EMPTY_LOOK, mixHex, type Look } from '../cosmetics';
import type { BattleFx, FxEntities } from '../../fx/effects';

/** Height scale per structure damage stage (100–66 %, 66–33 %, 33–0 %), rubble last. */
const STAGE_SCALE = [1, 0.86, 0.68];
const RUBBLE_SCALE = 0.14;

// Construction frame (C4-4): one shared unit box + one wood material for every site.
const frameGeo = new BoxGeometry(1, 1, 1);
const frameMat = new MeshStandardMaterial({ color: 0x9a6b3c, roughness: 0.9 });
const PLANK_FROM = 0.25; // progress at which the first plank appears
const FADE_FROM = 0.8; // the real model fades in over the last 20 %

/** Wooden frame of a w×d×h footprint: posts, beams, bracing and a stack of planks (userData.planks). */
function buildFrame(w: number, d: number, h: number): Group {
  const g = new Group();
  g.name = 'scaffold';
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number): Mesh => {
    const m = new Mesh(frameGeo, frameMat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  const t = 0.18;
  const fh = h * 0.92;
  const hx = w / 2 - t;
  const hz = d / 2 - t;
  const px = [-hx, hx];
  const pz = [-hz, hz];
  for (const x of px) for (const z of pz) box(t, fh, t, x, fh / 2, z);
  for (const y of [0.15, fh * 0.5, fh]) {
    for (const z of pz) box(hx * 2 + t, t * 0.8, t * 0.8, 0, y, z);
    for (const x of px) box(t * 0.8, t * 0.8, hz * 2 + t, x, y, 0);
  }
  // Diagonal braces on the two long faces.
  const len = Math.hypot(hx * 2, fh * 0.5);
  const ang = Math.atan2(fh * 0.5, hx * 2);
  for (const z of pz) {
    const b = box(len, t * 0.6, t * 0.6, 0, fh * 0.25, z);
    b.rotation.z = ang;
  }
  // Planks, lowest first, on the four faces.
  const rows = Math.max(3, Math.round(fh / 0.45));
  const planks: Mesh[] = [];
  for (let r = 0; r < rows; r++) {
    const y = 0.3 + (r / rows) * (fh - 0.4);
    planks.push(box(hx * 2, 0.3, 0.06, 0, y, -hz - 0.02));
    planks.push(box(hx * 2, 0.3, 0.06, 0, y + 0.02, hz + 0.02));
    planks.push(box(0.06, 0.3, hz * 2, -hx - 0.02, y, 0));
    planks.push(box(0.06, 0.3, hz * 2, hx + 0.02, y + 0.02, 0));
  }
  for (const p of planks) p.visible = false;
  g.userData.planks = planks;
  return g;
}

/** Shows planks in order as progress goes from 25 % to 100 %. */
function setFramePlanks(g: Object3D, progress: number): void {
  const planks = g.userData.planks as Mesh[];
  const n = Math.round(
    Math.max(0, Math.min(1, (progress - PLANK_FROM) / (1 - PLANK_FROM))) * planks.length,
  );
  if (g.userData.n === n) return;
  g.userData.n = n;
  for (let i = 0; i < planks.length; i++) planks[i]!.visible = i < n;
}
const barGeo = new PlaneGeometry(1, 1);
barGeo.translate(0.5, 0, 0);
const barBgMat = new MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.75 });
const barMats = new Map<number, MeshBasicMaterial>();
function barMat(color: number): MeshBasicMaterial {
  let m = barMats.get(color);
  if (!m) {
    m = new MeshBasicMaterial({ color });
    barMats.set(color, m);
  }
  return m;
}

interface HpBar {
  group: Group;
  fill: Mesh;
}

function makeBar(width: number, color: number): HpBar {
  const group = new Group();
  const bg = new Mesh(barGeo, barBgMat);
  bg.scale.set(width + 0.12, 0.34, 1);
  bg.position.x = -(width + 0.12) / 2;
  const fill = new Mesh(barGeo, barMat(color));
  fill.scale.set(width, 0.22, 1);
  fill.position.set(-width / 2, 0, 0.01);
  for (const m of [bg, fill]) {
    m.renderOrder = 10;
    (m.material as Material).depthTest = false;
  }
  group.add(bg, fill);
  return { group, fill };
}

interface Rec {
  obj: Object3D;
  key: string;
  barColor: number;
  bar: HpBar | null;
  /** v1.1 construction: progress bar and scaffolding (only while `build` is set). */
  pbar: HpBar | null;
  scaffold: Object3D | null;
  /** Fade state of the real model while it is being built (quantised alpha, cloned materials). */
  fade: { alpha: number; orig: Map<Mesh, Material | Material[]> } | null;
  barWidth: number;
  /** Bar height above the entity origin. */
  top: number;
  kind: ViewEntity['kind'];
  crystal: Object3D | null;
  /** Model rig (animation state, damage stages, moving parts); null for placeholders. */
  rig: Rig | null;
  lastX: number;
  lastZ: number;
  lastY: number;
  /** Velocity (m/s) from the interpolated movement, inherited by a ragdoll. */
  vx: number;
  vz: number;
  /** Time and distance accumulated while the animation was skipped (animation LOD). */
  accDt: number;
  accMoved: number;
  /** K5: smoothed render position (units) and the yaw turned toward the interpolated one. */
  smooth: SmoothState | null;
  yaw: number;
  /** K6: material swap of a running hit flash. */
  flash: FlashStore | null;
}

/** A dead unit playing its death clip before it is removed. */
interface Ghost {
  obj: Object3D;
  rig: Rig;
  until: number;
}

/** K6: a dead unit's clip is sped up to fit `CLIENT.deathMs` (the clips last about a second). */
const DEATH_SECONDS = CLIENT.deathMs / 1000;
const DEATH_SPEED = 1 / DEATH_SECONDS;
const DEATH_WINDOW = 0.8;

export interface EntityRendererOptions {
  /** Applied to the materials of every structure (fog-of-war shading). */
  patchStructure?: <M extends Material>(m: M) => M;
}

type StructInfo = NonNullable<ReturnType<FxEntities['structureInfo']>>;

export class EntityRenderer implements FxEntities {
  readonly root = new Group();
  private recs = new Map<number, Rec>();
  private ghosts: Ghost[] = [];
  private structures = new Map<number, ViewEntity>();
  /** Last info of removed structures (a death event can arrive after the entity left). */
  private gone = new Map<number, StructInfo>();
  private lastNow = 0;
  private mapByKey = new Map<string, MapStructureDef>();
  private castleCenter: { x: number; z: number };
  selected = new Set<number>();
  /** K4: Alt held shows every health bar. */
  altBars = false;
  /** K6: attack swings waiting for their render time (events arrive `interpDelayMs` early). */
  private swings: { id: number; at: number }[] = [];
  /** Cosmetics of the owner of each side (set by the game client; empty = defaults). */
  look: (side: Side) => Look = () => EMPTY_LOOK;
  /** Entities not drawn (the owner's own hero in first person, TECH_PLAN §11.5). */
  hidden = new Set<number>();
  /** Battle effects (ragdolls on death, P13); null = ghost fallback only. */
  fx: BattleFx | null = null;
  private gfx: (typeof GFX)[keyof typeof GFX] = GFX[GFX_DEFAULT];
  private readonly seen = new Set<number>();
  private readonly frustum = new Frustum();
  private readonly vp = new Matrix4();
  /** Per-frame counters for tests and the bench (animations run / skipped, bars drawn). */
  readonly stats = { animated: 0, throttled: 0, frozen: 0, offscreen: 0, bars: 0 };

  /** K6: the sim's attackStart events start the attack clip at render time. */
  onEvents(events: readonly { t: string; id?: number }[], now: number): void {
    for (const ev of events) {
      if (ev.t === 'attack' && ev.id !== undefined)
        this.swings.push({ id: ev.id, at: now + CLIENT.interpDelayMs });
    }
  }

  private runSwings(now: number): void {
    if (this.swings.length === 0) return;
    this.swings = this.swings.filter((s) => {
      if (s.at > now) return true;
      const rec = this.recs.get(s.id);
      const type = rec?.obj.userData.unitType as string | undefined;
      if (rec?.rig?.swing && type) {
        const st = UNIT_STATS[type as keyof typeof UNIT_STATS];
        const ranged = st?.attack === 'ranged';
        const secs = ranged
          ? COMBAT.rangedWindup + COMBAT.backswing.ranged
          : COMBAT.meleeWindup + COMBAT.backswing.melee;
        rec.rig.swing(secs, type);
      }
      return false;
    });
  }

  /** Applies the graphics preset (HP bar rules, bar cap, animation LOD distances). */
  configure(gfx: (typeof GFX)[keyof typeof GFX]): void {
    this.gfx = gfx;
  }

  constructor(
    scene: Scene,
    map: BuiltMap,
    private readonly opts: EntityRendererOptions = {},
  ) {
    this.root.name = 'entities';
    scene.add(this.root);
    this.castleCenter = map.def.castleCenter;
    for (const s of map.structures) this.mapByKey.set(mapKey(s.type, s.center.x, s.center.z), s);
  }

  /** Footprint (w, d, h) of a structure entity. */
  structureSize(e: ViewEntity): { w: number; d: number; h: number } {
    const def = this.mapByKey.get(mapKey(e.type, e.x, e.z));
    if (def) return { w: def.rect.x1 - def.rect.x0, d: def.rect.z1 - def.rect.z0, h: def.height };
    const st = STRUCTURE_STATS[e.type as StructureType];
    if (!st) return { w: 2, d: 2, h: 2 };
    const quarter = Math.round(e.yaw / (Math.PI / 2)) & 1;
    const [fw, fd] = st.footprint;
    return { w: quarter ? fd : fw, d: quarter ? fw : fd, h: Math.max(0.3, st.height) };
  }

  private create(e: ViewEntity, team: number, barColor: number): Rec {
    const id = assetIdFor(e);
    const look = this.look(e.side);
    let ctx: AssetCtx = { team, w: 1, d: 1, h: 1 };
    let barWidth = 1.2;
    let top = 2.4;
    if (e.kind === 'Structure') {
      const s = this.structureSize(e);
      const def = this.mapByKey.get(mapKey(e.type, e.x, e.z));
      ctx = {
        team,
        ...s,
        masonry: e.side === 'DEF' ? look.wall : undefined,
        quarter: (Math.round(e.yaw / (Math.PI / 2)) & 1) === 1,
        facing:
          def && WALL_RING.has(def.type)
            ? SIDE_YAW[wallSide(def.key, def.center.x, def.center.z, this.castleCenter)]
            : undefined,
      };
      barWidth = Math.min(6, Math.max(2, Math.max(s.w, s.d)));
      top = s.h + 1.6;
    } else if (e.kind === 'Hero') {
      ctx = { ...ctx, skin: look.skin?.[e.type as HeroClass] };
      top = 2.6;
      barWidth = 1.6;
    } else if (e.kind === 'Unit') {
      if (e.type === 'troll') top = 4.2;
      else if (e.type === 'ram' || e.type === 'catapult') top = 3.6;
      else if (e.type === 'siegeTower') top = 10.6;
      if (top > 3) barWidth = 2.4;
    }
    const obj = AssetRegistry.create(id, ctx);
    if (e.kind === 'Structure' && this.opts.patchStructure) {
      obj.traverse((c) => {
        if (c instanceof Mesh) this.opts.patchStructure!(c.material as Material);
      });
    }
    obj.userData.entityId = e.id;
    if (e.kind === 'Unit') obj.userData.unitType = e.type;
    this.root.add(obj);
    return {
      obj,
      key: this.keyOf(e, team),
      barColor,
      bar: null,
      pbar: null,
      scaffold: null,
      fade: null,
      barWidth,
      top,
      kind: e.kind,
      crystal: obj.getObjectByName('coreCrystal') ?? null,
      rig: (obj.userData.rig as Rig | undefined) ?? null,
      lastX: e.x,
      lastZ: e.z,
      lastY: e.y,
      vx: 0,
      vz: 0,
      accDt: 0,
      accMoved: 0,
      smooth: null,
      yaw: e.yaw,
      flash: null,
    };
  }

  /**
   * Places every sampled entity; removes objects of entities that are no longer in view.
   * `lastDamaged` holds the local time (ms) of each entity's last HP drop.
   */
  sync(
    samples: readonly InterpolatedEntity[],
    viewer: Side,
    camera: Camera,
    now: number,
    lastDamaged: ReadonlyMap<number, number>,
  ): void {
    const seen = this.seen;
    seen.clear();
    const st = this.stats;
    st.animated = st.throttled = st.frozen = st.offscreen = st.bars = 0;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const cam = camera.position;
    const lodScale = this.gfx.animDistScale;
    const rawDt = this.lastNow > 0 ? Math.max(0, (now - this.lastNow) / 1000) : 0;
    const dt = Math.min(0.1, rawDt);
    this.lastNow = now;
    this.tickGhosts(dt, now);
    this.runSwings(now);
    for (const s of samples) {
      const e = s.e;
      seen.add(e.id);
      const barColor = e.side === viewer ? CLIENT.ownColor : CLIENT.enemyColor;
      const army = this.look(e.side).team;
      const team = army === undefined ? barColor : mixHex(barColor, army, 0.5);
      let rec = this.recs.get(e.id);
      const key = this.keyOf(e, team);
      if (rec && rec.key !== key) {
        this.drop(e.id, rec);
        rec = undefined;
      }
      if (!rec) {
        rec = this.create(e, team, barColor);
        this.recs.set(e.id, rec);
      }
      if (e.kind === 'Structure') this.structures.set(e.id, e);
      const o = rec.obj;
      o.visible = !this.hidden.has(e.id);
      // K5: units get the critically damped filter and a turn-rate limited facing.
      let px = s.x;
      let pz = s.z;
      let yaw = s.yaw;
      if (e.kind === 'Unit') {
        const sm = (rec.smooth ??= { x: s.x, z: s.z, vx: 0, vz: 0 });
        if (rawDt > 0 && rawDt <= 0.5) {
          smoothStep(sm, s.x, s.z, dt);
          const size = UNIT_STATS[e.type as keyof typeof UNIT_STATS]?.size ?? 'infantry';
          rec.yaw = turnToward(rec.yaw, s.yaw, MOVEMENT.physics[size].turnRate * dt);
        } else {
          sm.x = s.x;
          sm.z = s.z;
          sm.vx = sm.vz = 0;
          rec.yaw = s.yaw;
        }
        px = sm.x;
        pz = sm.z;
        yaw = rec.yaw;
      }
      let y = s.y;
      if (e.flags & ViewFlag.UNDERGROUND) y -= 1.4;
      o.position.set(px, y, pz);
      const ago = (now - (lastDamaged.get(e.id) ?? -Infinity)) / 1000;
      // K6: hit flash; the damage event arrives `interpDelayMs` before the unit is drawn at that time.
      if (e.kind === 'Unit' || e.kind === 'Hero') {
        const flashAgo = ago * 1000 - CLIENT.interpDelayMs;
        const on = o.visible && flashAgo >= 0 && flashAgo < CLIENT.hitFlashMs;
        if (on && !rec.flash) rec.flash = applyFlash(o);
        else if (!on && rec.flash) {
          clearFlash(rec.flash);
          rec.flash = null;
        }
      }
      const moved = Math.hypot(px - rec.lastX, pz - rec.lastZ);
      if (rawDt > 0.001) {
        rec.vx = (px - rec.lastX) / rawDt;
        rec.vz = (pz - rec.lastZ) / rawDt;
      }
      const lastY = rec.lastY;
      rec.lastX = px;
      rec.lastZ = pz;
      rec.lastY = s.y;
      if (rec.rig) {
        // Animation LOD (§11.3): full rate near the camera, ANIM_LOD.throttledHz beyond, frozen
        // far away; entities outside the view frustum are not animated at all.
        rec.accDt += dt;
        rec.accMoved += moved;
        let run = true;
        if (e.kind === 'Unit') {
          const d = Math.hypot(px - cam.x, y - cam.y, pz - cam.z);
          const lod = animLod(d, rec.accDt, lodScale);
          if (!o.visible) run = false;
          else if (lod === 'frozen') {
            run = false;
            rec.accDt = rec.accMoved = 0;
            st.frozen++;
          } else if (lod === 'skip') {
            run = false;
            st.throttled++;
          } else if (!this.frustum.containsPoint(o.position) && d > 12) {
            run = false;
            st.offscreen++;
            rec.accDt = Math.min(rec.accDt, 1);
          }
        }
        if (run) {
          rec.rig.update({
            e,
            dt: Math.min(0.25, rec.accDt),
            now,
            moved: rec.accMoved,
            speed: rec.accDt > 0.001 ? rec.accMoved / rec.accDt : 0,
            hitAgo: ago,
          });
          rec.accDt = rec.accMoved = 0;
          st.animated++;
        }
        if (e.kind !== 'Structure' || e.type === 'ladder') o.rotation.y = yaw;
      } else if (e.kind === 'Structure') {
        const rubble = (e.flags & ViewFlag.RUBBLE) !== 0;
        const site = e.build !== undefined && !rubble;
        // Construction site: the building rises with its progress inside a scaffold frame.
        o.scale.y = rubble ? RUBBLE_SCALE : site ? 1 : (STAGE_SCALE[e.state] ?? 1);
        this.updateSite(rec, e, o, site, px, y, pz, camera);
        if (e.type === 'ladder') o.rotation.y = s.yaw;
      } else if (e.kind === 'Projectile') {
        // Pitch along the flight path (yaw alone made arrows fly flat).
        o.rotation.set(-Math.atan2(s.y - lastY, Math.max(0.01, moved)), s.yaw, 0, 'YXZ');
      } else {
        o.rotation.y = yaw;
      }
      if (rec.crystal) {
        rec.crystal.rotation.y = now * 0.0008;
        rec.crystal.position.y = 3 + Math.sin(now * 0.002) * 0.25;
      }
      // HP bar.
      const show =
        o.visible &&
        hpBarVisible(e, this.selected.has(e.id), ago, this.gfx.hpBars, this.altBars) &&
        (e.kind !== 'Unit' || st.bars < this.gfx.hpBarCap);
      if (show) {
        st.bars++;
        if (!rec.bar) {
          rec.bar = makeBar(rec.barWidth, rec.barColor);
          this.root.add(rec.bar.group);
        }
        const frac = Math.max(0, Math.min(1, e.hp / e.maxHp));
        rec.bar.fill.scale.x = rec.barWidth * frac;
        const scaleY = e.kind === 'Structure' ? o.scale.y : 1;
        rec.bar.group.position.set(px, y + rec.top * scaleY, pz);
        rec.bar.group.quaternion.copy(camera.quaternion);
        rec.bar.group.visible = true;
      } else if (rec.bar) {
        rec.bar.group.visible = false;
      }
    }
    for (const [id, rec] of this.recs) {
      if (seen.has(id)) continue;
      // A unit that was hit just before it left the snapshot died: let it fall.
      const ago = (now - (lastDamaged.get(id) ?? -Infinity)) / 1000;
      const died = this.fx?.died(id) ?? false;
      const model = rec.obj.userData.model as Object3D | undefined;
      if (model && rec.obj.visible && (died || ago < DEATH_WINDOW)) {
        const yaw = rec.obj.rotation.y;
        if (this.fx?.spawnRagdoll(id, rec.obj, model, { x: rec.vx, z: rec.vz }, yaw, now)) {
          this.drop(id, rec, true);
          continue;
        }
      }
      if (rec.rig?.die && rec.obj.visible && ago < DEATH_WINDOW) this.toGhost(rec, now);
      this.drop(id, rec);
    }
  }

  private toGhost(rec: Rec, now: number): void {
    const rig = rec.rig!;
    rig.die!();
    this.ghosts.push({ obj: rec.obj, rig, until: now + DEATH_SECONDS * 1000 });
  }

  private tickGhosts(dt: number, now: number): void {
    if (this.ghosts.length === 0) return;
    this.ghosts = this.ghosts.filter((g) => {
      if (now >= g.until) {
        this.root.remove(g.obj);
        return false;
      }
      g.rig.tick?.(dt * DEATH_SPEED);
      return true;
    });
  }

  /** Cache key of a drawn object: it is rebuilt when the asset or any cosmetic changes. */
  private keyOf(e: ViewEntity, team: number): string {
    const look = this.look(e.side);
    const skin = e.kind === 'Hero' ? look.skin?.[e.type as HeroClass] : undefined;
    const wall = e.kind === 'Structure' && e.side === 'DEF' ? look.wall : undefined;
    return `${assetIdFor(e)}|${team}|${skin ?? ''}|${wall ?? ''}`;
  }

  /** Scaffold frame + progress bar of a construction site (C4-4); removed once it is finished. */
  private updateSite(
    rec: Rec,
    e: ViewEntity,
    o: Object3D,
    site: boolean,
    px: number,
    y: number,
    pz: number,
    camera: Camera,
  ): void {
    if (!site) {
      if (rec.scaffold) {
        o.remove(rec.scaffold); // geometry and material are shared: nothing to dispose
        rec.scaffold = null;
      }
      this.fadeModel(rec, o, 1);
      if (rec.pbar) rec.pbar.group.visible = false;
      return;
    }
    const progress = Math.max(0, Math.min(1, e.build ?? 0));
    if (!rec.scaffold) {
      const sz = this.structureSize(e);
      rec.scaffold = buildFrame(sz.w, sz.d, sz.h);
      o.add(rec.scaffold);
    }
    setFramePlanks(rec.scaffold, progress);
    this.fadeModel(rec, o, Math.max(0, (progress - FADE_FROM) / (1 - FADE_FROM)));
    if (!rec.pbar) {
      rec.pbar = makeBar(Math.max(2, rec.barWidth), 0xe0802a);
      this.root.add(rec.pbar.group);
    }
    rec.pbar.fill.scale.x = Math.max(2, rec.barWidth) * progress;
    rec.pbar.group.position.set(px, y + rec.top + 0.9, pz);
    rec.pbar.group.quaternion.copy(camera.quaternion);
    rec.pbar.group.visible = true;
  }

  /** Fades the real model (everything but the frame) in: hidden at 0, opaque at 1 (materials restored). */
  private fadeModel(rec: Rec, o: Object3D, alphaIn: number): void {
    const alpha = Math.round(alphaIn * 10) / 10;
    if ((rec.fade?.alpha ?? 1) === alpha) return;
    const fade = (rec.fade ??= { alpha: 1, orig: new Map() });
    fade.alpha = alpha;
    o.traverse((c) => {
      if (!(c instanceof Mesh) || c.parent === rec.scaffold) return;
      if (alpha >= 1) {
        const orig = fade.orig.get(c);
        if (orig) {
          for (const m of Array.isArray(c.material) ? c.material : [c.material]) m.dispose();
          c.material = orig;
        }
        c.visible = true;
      } else if (alpha <= 0) {
        c.visible = false;
      } else {
        if (!fade.orig.has(c)) {
          fade.orig.set(c, c.material);
          c.material = Array.isArray(c.material)
            ? c.material.map((m) => m.clone())
            : c.material.clone();
        }
        c.visible = true;
        for (const m of Array.isArray(c.material) ? c.material : [c.material]) {
          m.transparent = true;
          m.opacity = alpha;
          m.depthWrite = alpha > 0.9;
        }
      }
    });
    if (alpha >= 1) rec.fade = null;
  }

  private drop(id: number, rec: Rec, keepObject = false): void {
    if (rec.fade) this.fadeModel(rec, rec.obj, 1); // frees the cloned fade materials
    if (rec.flash) clearFlash(rec.flash);
    if (!keepObject && !this.ghosts.some((g) => g.obj === rec.obj)) this.root.remove(rec.obj);
    if (rec.bar) this.root.remove(rec.bar.group);
    if (rec.pbar) this.root.remove(rec.pbar.group);
    if (rec.kind === 'Structure') {
      const info = this.structureInfo(id);
      if (info) {
        this.gone.set(id, info);
        if (this.gone.size > 64) this.gone.delete(this.gone.keys().next().value as number);
      }
    }
    this.recs.delete(id);
    this.structures.delete(id);
  }

  get count(): number {
    return this.recs.size;
  }

  /** Hit stagger / knockback stumble on a drawn humanoid (P13-2); false when it has no rig. */
  stagger(id: number, dx: number, dz: number, kind: 'hit' | 'knockback'): boolean {
    const r = this.recs.get(id);
    if (!r?.rig?.stagger) return false;
    r.rig.stagger(dx, dz, kind);
    return true;
  }

  /** Footprint, ground position and type of a drawn structure (fracture, trap effects). */
  structureInfo(id: number): StructInfo | null {
    const r = this.recs.get(id);
    if (!r) return this.gone.get(id) ?? null;
    if (r.kind !== 'Structure') return null;
    const e = this.structures.get(id);
    if (!e) return null;
    const s = this.structureSize(e);
    const info = {
      x: r.obj.position.x,
      y: r.obj.position.y,
      z: r.obj.position.z,
      ...s,
      type: e.type as string,
    };
    return info;
  }

  /** World position of a drawn entity (camera focus, selection rings). */
  positionOf(id: number): { x: number; y: number; z: number } | null {
    const r = this.recs.get(id);
    return r ? { x: r.obj.position.x, y: r.obj.position.y, z: r.obj.position.z } : null;
  }

  /** Drawn entity ids (picking). */
  ids(): IterableIterator<number> {
    return this.recs.keys();
  }

  dispose(): void {
    for (const g of this.ghosts) this.root.remove(g.obj);
    this.ghosts = [];
    disposeFlashVariants();
    for (const [id, rec] of this.recs) this.drop(id, rec);
    this.root.removeFromParent();
  }
}

/** Map structures laid along the wall rings (orientation from their side, `wallFit.ts`). */
const WALL_RING: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
]);

function mapKey(type: string, x: number, z: number): string {
  return `${type}|${Math.round(x * 2)}|${Math.round(z * 2)}`;
}
