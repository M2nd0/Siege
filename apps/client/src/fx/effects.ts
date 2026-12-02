/**
 * Battle feel orchestrator (TECH_PLAN §11.8, P13): turns sim events and snapshot entities into
 * hit stagger, ragdolls, wall fracture and particle effects. Client only and cosmetic; events
 * may arrive in any order relative to snapshots, so everything degrades quietly when an entity
 * is unknown.
 */
import type { Object3D, Scene } from 'three';
import { PHYSICS, sampleHeight, type BuiltMap, type ViewEntity } from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import type { InterpolatedEntity } from '../net/interp';
import { getGfx } from './gfx';
import { Debris } from './debris';
import { Particles, type Emit } from './particles';
import { PhysicsWorld, physicsReady } from './physics';
import { RagdollManager } from './ragdoll';

/** What the effects need from the entity layer. */
export interface FxEntities {
  /** Applies a stagger to the drawn entity; false when it has no rig. */
  stagger(id: number, dx: number, dz: number, kind: 'hit' | 'knockback'): boolean;
  /** Footprint and ground position of a drawn structure. */
  structureInfo(
    id: number,
  ): { x: number; y: number; z: number; w: number; d: number; h: number; type: string } | null;
}

/** Structures that shed chunks (walls, gates, towers). */
const FRACTURE = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
  'reinforcementGate',
  'arrowTower',
  'ballista',
  'magicTower',
]);

const AREA_R: Record<string, number> = { fireRain: 8, oil: 4, arrowRain: 6, meteor: 5, charge: 2 };
const AOE_CAUSES = new Set(['aoe', 'ability', 'trap', 'burn']);

const FIRE = [0xffd27a, 0xff6a1f] as const;
const ICE = [0xdff6ff, 0x62b8ff] as const;
const MAGIC = [0xd9b8ff, 0x7a3bff] as const;
const DUST = [0xb7a98f, 0x8c8272] as const;
const SMOKE = [0x9a9690, 0x625e58] as const;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const irnd = (a: number, b: number): number => Math.floor(rnd(a, b + 1));

export class BattleFx {
  readonly particles: Particles;
  readonly physics: PhysicsWorld | null;
  readonly ragdolls: RagdollManager | null;
  readonly debris: Debris | null;
  /** Entities that died (event seen), id → time (ms): their removal becomes a ragdoll. */
  private deaths = new Map<number, number>();
  private lastPos = new Map<number, { x: number; z: number }>();
  private carry = new Map<string, number>();
  private budget = 0;
  /** Counters for tests and the bench. */
  stats = { ragdolls: 0, chunks: 0, staggers: 0, emitted: 0 };
  entities: FxEntities | null = null;
  lookup: (id: number) => ViewEntity | undefined = () => undefined;

  constructor(
    private readonly scene: Scene,
    private readonly map: BuiltMap,
    gfx = getGfx(),
  ) {
    this.particles = new Particles(scene, gfx.particleCap, gfx.particleDensity);
    const R = physicsReady();
    this.physics = R ? new PhysicsWorld(R, map) : null;
    this.ragdolls = this.physics ? new RagdollManager(this.physics, gfx.ragdollCap) : null;
    this.debris = this.physics ? new Debris(scene, this.physics, gfx.debrisCap) : null;
  }

  private gy(x: number, z: number): number {
    return sampleHeight(
      this.map,
      Math.max(0, Math.min(this.map.size, x)),
      Math.max(0, Math.min(this.map.size, z)),
    );
  }

  // ------------------------------------------------------------------ events

  onEvents(events: readonly SimEvent[], now = performance.now()): void {
    this.budget = 24;
    for (const ev of events) {
      switch (ev.t) {
        case 'damage':
          this.onDamage(ev);
          break;
        case 'knockback':
          if (this.entities?.stagger(ev.id, ev.dirX, ev.dirZ, 'knockback')) this.stats.staggers++;
          break;
        case 'death': {
          this.deaths.set(ev.id, now);
          const k = AOE_CAUSES.has(ev.cause) ? 1.8 : 1;
          this.ragdolls?.onDeath(
            ev.id,
            { x: ev.impulse.x * k, y: ev.impulse.y * k, z: ev.impulse.z * k },
            now,
          );
          if (ev.structure) this.collapse(ev.id);
          break;
        }
        case 'structure_stage':
          if (ev.stage > 0) this.shed(ev.id);
          break;
        case 'breach': {
          const i = this.entities?.structureInfo(ev.id);
          if (i) this.dust(i.x, i.y + i.h * 0.5, i.z, 14, 2.4);
          break;
        }
        case 'ability':
          this.onArea(ev.ability, ev.x, ev.z, ev.targetId);
          break;
        case 'hero_ability':
          this.onHeroAbility(ev);
          break;
        case 'trap_triggered':
          this.onTrap(ev.id);
          break;
        case 'charge_planted':
          this.sparks(ev.x, this.gy(ev.x, ev.z) + 0.3, ev.z, 8, FIRE);
          break;
        case 'charge_exploded':
          this.explosion(ev.x, this.gy(ev.x, ev.z), ev.z, 5);
          break;
        default:
          break;
      }
    }
    if (this.deaths.size > 256) this.deaths.clear();
  }

  private onDamage(ev: Extract<SimEvent, { t: 'damage' }>): void {
    const target = this.lookup(ev.id);
    const src = ev.sourceId ? this.lookup(ev.sourceId) : undefined;
    let dx = target && src ? target.x - src.x : Math.sin(ev.id * 12.9898);
    let dz = target && src ? target.z - src.z : Math.cos(ev.id * 78.233);
    if (Math.hypot(dx, dz) < 1e-3) {
      dx = 1;
      dz = 0;
    }
    if (target && (target.kind === 'Unit' || target.kind === 'Hero')) {
      if (this.entities?.stagger(ev.id, dx, dz, 'hit')) this.stats.staggers++;
    }
    if (this.budget-- <= 0) return;
    const y = (target?.y ?? this.gy(ev.x, ev.z)) + (target?.kind === 'Structure' ? 1.5 : 1.1);
    if (target?.kind === 'Structure') this.dust(ev.x, y, ev.z, 2, 0.8);
    else this.sparks(ev.x, y, ev.z, 3, [0xffe9c2, 0xff8a4a]);
  }

  private onTrap(id: number): void {
    const i = this.entities?.structureInfo(id);
    const e = this.lookup(id);
    const type = i?.type ?? (e?.type as string | undefined);
    const x = i?.x ?? e?.x;
    const z = i?.z ?? e?.z;
    if (x === undefined || z === undefined) return;
    const y = this.gy(x, z);
    switch (type) {
      case 'spikes':
        this.dust(x, y + 0.3, z, 8, 1.2);
        this.sparks(x, y + 0.6, z, 10, [0xd9d9d9, 0x9a9a9a]);
        break;
      case 'burningOil':
        this.fireBurst(x, y, z, 3);
        break;
      case 'iceRune':
        this.iceBurst(x, y, z, 3);
        break;
      case 'trapdoor':
        this.dust(x, y + 0.2, z, 16, 2);
        break;
      default:
        this.dust(x, y + 0.2, z, 8, 1.2);
    }
  }

  private onArea(ability: string, x: number, z: number, targetId: number): void {
    const t = targetId ? this.lookup(targetId) : undefined;
    const px = t?.x ?? x;
    const pz = t?.z ?? z;
    const y = this.gy(px, pz);
    if (ability === 'fireRain') this.fireBurst(px, y, pz, 6);
    else if (ability === 'freezeWall') this.iceBurst(px, y + 1, pz, 4);
    else if (ability === 'summonTroll') {
      this.dust(px, y + 0.4, pz, 40, 4);
      this.ring(px, y + 0.2, pz, 5, DUST);
    }
  }

  private onHeroAbility(ev: Extract<SimEvent, { t: 'hero_ability' }>): void {
    const { x, y, z, tx, tz } = ev;
    const ty = this.gy(tx, tz);
    switch (ev.ability) {
      case 'fireball':
        this.fireBurst(tx, ty + 0.5, tz, 3);
        break;
      case 'iceBlast':
        this.iceBurst(tx, ty + 0.8, tz, 4);
        break;
      case 'meteor':
        this.explosion(tx, ty, tz, 6);
        break;
      case 'fireArrow':
        this.sparks(tx, ty + 1, tz, 14, FIRE);
        break;
      case 'arrowRain':
        this.ring(tx, ty + 0.3, tz, 6, [0xffe9a8, 0xd8c27a]);
        break;
      case 'warCry':
        this.ring(x, y + 0.3, z, 8, [0xffe08a, 0xffa31a]);
        this.sparks(x, y + 1, z, 16, [0xffe08a, 0xffa31a]);
        break;
      case 'charge':
        this.dust(x, y + 0.3, z, 14, 1.6);
        break;
      case 'shieldBash':
        this.sparks(tx, ty + 1.2, tz, 14, [0xcfe3ff, 0x6fa8ff]);
        break;
      case 'sword':
      case 'dagger':
        this.sparks(tx, ty + 1.2, tz, 5, [0xffffff, 0xcfd8e6]);
        break;
      case 'smokeBomb':
        this.dust(x, y + 0.6, z, 30, 3.2, SMOKE);
        break;
      case 'plantCharge':
      case 'layTrap':
      case 'disarmTraps':
        this.dust(tx, ty + 0.3, tz, 6, 0.9);
        break;
      case 'sabotage':
        this.sparks(tx, ty + 1, tz, 14, [0xb78cff, 0x7a3bff]);
        break;
      case 'dodge':
        this.dust(x, y + 0.2, z, 8, 1);
        break;
      case 'bolt':
        this.glowBall(tx, ty + 1.2, tz, MAGIC, 1.2);
        break;
      default:
        this.sparks(x, y + 1.4, z, 4, [0xffe9a8, 0xff9a4a]);
    }
  }

  // ------------------------------------------------------------------ fracture

  private chunkColor(type: string): number {
    return type === 'woodWall' || type === 'gate' || type === 'reinforcementGate'
      ? 0x6b4a2b
      : 0x8a8782;
  }

  private spawnChunks(
    i: { x: number; y: number; z: number; w: number; d: number; h: number; type: string },
    n: number,
  ): void {
    if (!this.debris) return;
    const longX = i.w >= i.d;
    const [lo, hi] = PHYSICS.chunkSize;
    for (let k = 0; k < n; k++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const jx = (Math.random() - 0.5) * i.w;
      const jz = (Math.random() - 0.5) * i.d;
      const dirX = longX ? (Math.random() - 0.5) * 0.5 : side;
      const dirZ = longX ? side : (Math.random() - 0.5) * 0.5;
      this.debris.spawn({
        x: i.x + jx,
        y: i.y + i.h * rnd(0.55, 1),
        z: i.z + jz,
        dirX,
        dirZ,
        speed: rnd(1.5, 4.5),
        size: rnd(lo, hi),
        color: this.chunkColor(i.type),
      });
      this.stats.chunks++;
    }
  }

  /** A stage change: 3–5 chunks break off and fall, with a dust burst. */
  shed(id: number): void {
    const i = this.entities?.structureInfo(id);
    if (!i || !FRACTURE.has(i.type)) return;
    const [a, b] = PHYSICS.chunksPerStage;
    this.spawnChunks(i, irnd(a, b));
    this.dust(i.x, i.y + i.h * 0.7, i.z, 10, Math.min(3, Math.max(i.w, i.d) * 0.4));
  }

  /** 0 HP: all remaining chunks fall and a large dust cloud rises. */
  collapse(id: number): void {
    const i = this.entities?.structureInfo(id);
    if (!i || !FRACTURE.has(i.type)) return;
    const [a, b] = PHYSICS.chunksOnCollapse;
    this.spawnChunks(i, irnd(a, b));
    this.dust(i.x, i.y + i.h * 0.5, i.z, 36, Math.min(5, Math.max(i.w, i.d) * 0.7), DUST, 1.4);
  }

  // ------------------------------------------------------------------ ragdolls

  /** Swaps a unit's skinned model for a ragdoll (called by the entity layer on removal). */
  spawnRagdoll(
    entityId: number,
    obj: Object3D,
    model: Object3D,
    vel: { x: number; z: number },
    yaw: number,
    now: number,
  ): boolean {
    if (!this.ragdolls) return false;
    const imp = this.ragdolls.takePending(entityId, now) ?? {
      x: vel.x * 0.3,
      y: 1,
      z: vel.z * 0.3,
    };
    this.ragdolls.spawn(entityId, {
      obj,
      model,
      vel: { x: vel.x, y: 0, z: vel.z },
      impulse: imp,
      yaw,
    });
    this.stats.ragdolls++;
    return true;
  }

  /** True when a death event was seen for the entity (it left the snapshot because it died). */
  died(id: number): boolean {
    return this.deaths.delete(id);
  }

  // ------------------------------------------------------------------ presets

  private dust(
    x: number,
    y: number,
    z: number,
    n: number,
    r: number,
    c: readonly [number, number] = DUST,
    life = 1,
  ): void {
    for (let i = 0; i < n; i++) {
      this.particles.smoke({
        x,
        y,
        z,
        jitter: r * 0.5,
        spread: r * 0.8,
        vy: rnd(0.4, 1.6),
        life: rnd(0.8, 1.6) * life,
        size: rnd(0.9, 1.6) * r,
        grow: 2.2,
        color: c[0],
        color2: c[1],
        alpha: 0.55,
        drag: 1.5,
      });
    }
    this.stats.emitted += n;
  }

  private sparks(x: number, y: number, z: number, n: number, c: readonly [number, number]): void {
    for (let i = 0; i < n; i++) {
      this.particles.glow({
        x,
        y,
        z,
        spread: 4,
        vy: rnd(0.5, 3),
        life: rnd(0.25, 0.6),
        size: rnd(0.12, 0.25),
        grow: 0.3,
        color: c[0],
        color2: c[1],
        alpha: 1,
        gravity: -9,
        drag: 1,
      });
    }
    this.stats.emitted += n;
  }

  private glowBall(x: number, y: number, z: number, c: readonly [number, number], r: number): void {
    for (let i = 0; i < 10; i++) {
      this.particles.glow({
        x,
        y,
        z,
        spread: 2.5,
        life: rnd(0.3, 0.6),
        size: r,
        grow: 0.4,
        color: c[0],
        color2: c[1],
        alpha: 0.8,
        drag: 3,
      });
    }
  }

  fireBurst(x: number, y: number, z: number, r: number): void {
    for (let i = 0; i < 26; i++) {
      this.particles.glow({
        x,
        y,
        z,
        jitter: r * 0.4,
        spread: r * 0.9,
        vy: rnd(1, 5),
        life: rnd(0.5, 1.1),
        size: rnd(0.7, 1.4) * r * 0.5,
        grow: 0.4,
        color: FIRE[0],
        color2: FIRE[1],
        alpha: 0.9,
        drag: 1.2,
      });
    }
    for (let i = 0; i < 10; i++) {
      this.particles.smoke({
        x,
        y: y + 1,
        z,
        jitter: r * 0.5,
        spread: r * 0.5,
        vy: rnd(2, 4),
        life: rnd(1.2, 2.2),
        size: r * 0.8,
        grow: 2.5,
        color: SMOKE[0],
        color2: SMOKE[1],
        alpha: 0.28,
        drag: 0.8,
      });
    }
    this.stats.emitted += 36;
  }

  iceBurst(x: number, y: number, z: number, r: number): void {
    for (let i = 0; i < 28; i++) {
      this.particles.glow({
        x,
        y,
        z,
        jitter: r * 0.3,
        spread: r * 1.4,
        vy: rnd(0.5, 4),
        life: rnd(0.5, 1.2),
        size: rnd(0.15, 0.4),
        grow: 0.5,
        color: ICE[0],
        color2: ICE[1],
        alpha: 0.95,
        gravity: -6,
        drag: 1.4,
      });
    }
    this.ring(x, y - 0.5, z, r * 1.4, ICE);
    this.stats.emitted += 28;
  }

  explosion(x: number, y: number, z: number, r: number): void {
    this.fireBurst(x, y + 0.5, z, r);
    this.dust(x, y + 0.4, z, 24, r * 0.6);
    this.ring(x, y + 0.3, z, r * 1.5, FIRE);
  }

  ring(x: number, y: number, z: number, radius: number, c: readonly [number, number]): void {
    const n = 28;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.particles.glow({
        x,
        y,
        z,
        vx: Math.cos(a) * radius * 2.2,
        vz: Math.sin(a) * radius * 2.2,
        life: 0.45,
        size: 0.45,
        grow: 0.3,
        color: c[0],
        color2: c[1],
        alpha: 0.9,
        drag: 4.5,
      });
    }
    this.stats.emitted += n;
  }

  // ------------------------------------------------------------------ per frame

  private rate(key: string, perSec: number, dt: number): number {
    const v = (this.carry.get(key) ?? 0) + perSec * dt;
    const n = Math.floor(v);
    this.carry.set(key, v - n);
    return n;
  }

  /** Per-frame: physics, ragdolls, debris, particles and the continuous effects. */
  update(
    dt: number,
    now: number,
    samples: readonly InterpolatedEntity[],
    view: { heightPx: number; fovDeg: number },
  ): void {
    dt = Math.min(dt, 0.1);
    if (this.physics) {
      this.physics.update(dt);
      this.ragdolls!.update(dt, now);
      this.debris!.update(dt);
    }
    const seen = new Set<number>();
    for (const s of samples) {
      const e = s.e;
      if (e.kind === 'AreaEffect') this.areaFx(e, s, dt);
      else if (e.kind === 'Projectile') this.projectileFx(e, s, dt);
      else if (e.type === 'troll') {
        seen.add(e.id);
        const p = this.lastPos.get(e.id);
        if (p && Math.hypot(s.x - p.x, s.z - p.z) > 0.01) {
          for (let i = this.rate(`t${e.id}`, 7, dt); i > 0; i--)
            this.particles.smoke({
              x: s.x,
              y: s.y + 0.2,
              z: s.z,
              jitter: 1,
              spread: 1.2,
              vy: 0.8,
              life: 1.2,
              size: 1.8,
              grow: 2.2,
              color: DUST[0],
              color2: DUST[1],
              alpha: 0.45,
              drag: 1.5,
            });
        }
        this.lastPos.set(e.id, { x: s.x, z: s.z });
      } else if (e.type === 'core') this.coreFx(e, s, dt);
    }
    if (this.lastPos.size > seen.size + 8)
      for (const id of this.lastPos.keys()) if (!seen.has(id)) this.lastPos.delete(id);
    this.particles.setView(view.heightPx, view.fovDeg);
    this.particles.update(dt);
  }

  private areaFx(e: ViewEntity, s: InterpolatedEntity, dt: number): void {
    const r = AREA_R[e.type as string] ?? 3;
    const P = this.particles;
    const at = (): { x: number; z: number } => {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * r;
      return { x: s.x + Math.cos(a) * d, z: s.z + Math.sin(a) * d };
    };
    const k = `a${e.id}`;
    switch (e.type) {
      case 'fireRain':
        for (let i = this.rate(k, 70, dt); i > 0; i--) {
          const p = at();
          P.glow({
            x: p.x,
            y: s.y + 16,
            z: p.z,
            vy: -26,
            life: 0.62,
            size: 0.55,
            grow: 0.5,
            color: FIRE[0],
            color2: FIRE[1],
            alpha: 1,
          });
        }
        for (let i = this.rate(k + 'e', 25, dt); i > 0; i--) {
          const p = at();
          P.glow({
            x: p.x,
            y: s.y + 0.4,
            z: p.z,
            vy: rnd(1, 3),
            life: 0.8,
            size: 1.1,
            grow: 0.4,
            color: FIRE[0],
            color2: FIRE[1],
            alpha: 0.8,
          });
        }
        for (let i = this.rate(k + 's', 8, dt); i > 0; i--) {
          const p = at();
          P.smoke({
            x: p.x,
            y: s.y + 1,
            z: p.z,
            vy: 3,
            life: 1.6,
            size: 1.6,
            grow: 2.5,
            color: SMOKE[0],
            color2: SMOKE[1],
            alpha: 0.22,
          });
        }
        break;
      case 'oil':
        for (let i = this.rate(k, 45, dt); i > 0; i--) {
          const p = at();
          P.glow({
            x: p.x,
            y: s.y + 0.3,
            z: p.z,
            vy: rnd(2, 4),
            life: rnd(0.5, 0.9),
            size: 1.2,
            grow: 0.3,
            color: FIRE[0],
            color2: 0xc12a0a,
            alpha: 0.85,
            drag: 0.5,
          });
        }
        for (let i = this.rate(k + 's', 10, dt); i > 0; i--) {
          const p = at();
          P.smoke({
            x: p.x,
            y: s.y + 1.2,
            z: p.z,
            vy: 2.5,
            life: 1.8,
            size: 1.4,
            grow: 2.4,
            color: SMOKE[0],
            color2: SMOKE[1],
            alpha: 0.225,
          });
        }
        break;
      case 'arrowRain':
        for (let i = this.rate(k, 60, dt); i > 0; i--) {
          const p = at();
          P.glow({
            x: p.x,
            y: s.y + 14,
            z: p.z,
            vy: -34,
            life: 0.42,
            size: 0.22,
            grow: 1,
            color: 0xfff2c4,
            color2: 0xd8c27a,
            alpha: 1,
          });
        }
        for (let i = this.rate(k + 'd', 6, dt); i > 0; i--) {
          const p = at();
          P.smoke({
            x: p.x,
            y: s.y + 0.2,
            z: p.z,
            vy: 0.6,
            life: 0.8,
            size: 0.8,
            grow: 2,
            color: DUST[0],
            color2: DUST[1],
            alpha: 0.35,
          });
        }
        break;
      case 'meteor': {
        for (let i = this.rate(k, 40, dt); i > 0; i--) {
          const p = at();
          P.glow({
            x: p.x,
            y: s.y + 0.3,
            z: p.z,
            vy: rnd(2, 6),
            life: rnd(0.6, 1.2),
            size: 1.6,
            grow: 0.5,
            color: FIRE[0],
            color2: FIRE[1],
            alpha: 0.85,
          });
        }
        for (let i = this.rate(k + 's', 14, dt); i > 0; i--) {
          const p = at();
          P.smoke({
            x: p.x,
            y: s.y + 1,
            z: p.z,
            vy: 4,
            life: 2,
            size: 2.2,
            grow: 2.5,
            color: SMOKE[0],
            color2: SMOKE[1],
            alpha: 0.225,
          });
        }
        break;
      }
      case 'charge':
        for (let i = this.rate(k, 22, dt); i > 0; i--)
          P.glow({
            x: s.x,
            y: s.y + 0.6,
            z: s.z,
            spread: 2.4,
            vy: 1,
            life: 0.35,
            size: 0.18,
            color: 0xfff1b0,
            color2: 0xff8a1a,
            alpha: 1,
            gravity: -4,
          });
        break;
      default:
        break;
    }
    this.stats.emitted += 1;
  }

  private projectileFx(e: ViewEntity, s: InterpolatedEntity, dt: number): void {
    const P = this.particles;
    const k = `p${e.id}`;
    switch (e.type) {
      case 'stone':
        for (let i = this.rate(k, 40, dt); i > 0; i--)
          P.smoke({
            x: s.x,
            y: s.y,
            z: s.z,
            jitter: 0.2,
            life: 0.7,
            size: 0.7,
            grow: 2,
            color: 0x8a8782,
            color2: 0x4d4b48,
            alpha: 0.35,
            drag: 2,
          });
        break;
      case 'magic':
        for (let i = this.rate(k, 70, dt); i > 0; i--)
          P.glow({
            x: s.x,
            y: s.y,
            z: s.z,
            jitter: 0.2,
            spread: 0.6,
            life: 0.4,
            size: 0.45,
            grow: 0.3,
            color: MAGIC[0],
            color2: MAGIC[1],
            alpha: 0.9,
            drag: 2,
          });
        break;
      case 'bolt':
        for (let i = this.rate(k, 30, dt); i > 0; i--)
          P.glow({
            x: s.x,
            y: s.y,
            z: s.z,
            life: 0.22,
            size: 0.16,
            color: 0xffe9c2,
            color2: 0xb88a4a,
            alpha: 0.7,
          });
        break;
      default:
        for (let i = this.rate(k, 22, dt); i > 0; i--)
          P.glow({
            x: s.x,
            y: s.y,
            z: s.z,
            life: 0.16,
            size: 0.1,
            color: 0xfff2c4,
            color2: 0xc9b27a,
            alpha: 0.55,
          });
    }
  }

  private coreFx(e: ViewEntity, s: InterpolatedEntity, dt: number): void {
    const low = e.maxHp > 0 && e.hp / e.maxHp < 0.25;
    const P = this.particles;
    for (let i = this.rate('core', low ? 26 : 9, dt); i > 0; i--) {
      const a = Math.random() * Math.PI * 2;
      P.glow({
        x: s.x + Math.cos(a) * 0.9,
        y: s.y + 3 + rnd(-0.4, 0.6),
        z: s.z + Math.sin(a) * 0.9,
        vy: rnd(0.4, 1.4),
        life: rnd(0.8, 1.6),
        size: 0.3,
        color: low ? 0xff7ab0 : 0x9ad6ff,
        color2: low ? 0x6a1a8a : 0x4a6bff,
        alpha: low ? 0.95 : 0.7,
      });
    }
    if (low)
      for (let i = this.rate('coreS', 6, dt); i > 0; i--)
        P.smoke({
          x: s.x,
          y: s.y + 2,
          z: s.z,
          jitter: 1,
          vy: 2,
          life: 1.8,
          size: 1.4,
          grow: 2.2,
          color: SMOKE[0],
          color2: SMOKE[1],
          alpha: 0.35,
        });
  }

  /** Counts for tests / the bench. */
  get live(): {
    ragdolls: number;
    ragdollBodies: number;
    chunks: number;
    chunkBodies: number;
    particles: number;
  } {
    return {
      ragdolls: this.ragdolls?.count ?? 0,
      ragdollBodies: this.ragdolls?.liveBodies ?? 0,
      chunks: this.debris?.count ?? 0,
      chunkBodies: this.debris?.liveBodies ?? 0,
      particles: this.particles.alive,
    };
  }

  dispose(): void {
    this.ragdolls?.dispose();
    this.debris?.dispose();
    this.particles.dispose();
    this.physics?.dispose();
    void this.scene;
  }
}

export type { Emit };
