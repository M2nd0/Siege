/**
 * Hero-mode presentation (TECH_PLAN §11.5): the first-person view-model placeholder for the
 * four classes (shown only to the owner) and instant local effects for attacks and abilities
 * (TECH_PLAN §8.4: the visual starts on the client at once, damage comes from the server).
 */
import type { Scene, Vector3 } from 'three';
import {
  AdditiveBlending,
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
  type Camera,
  type Material,
} from 'three';
import { HERO_ABILITIES, HERO_VIEW, type HeroClass } from '@siege/shared';

/** Local effect kinds. */
export type FxKind = 'arc' | 'muzzle' | 'ring' | 'burst';

export interface FxSpec {
  kind: FxKind;
  color: number;
  /** World position (arc/muzzle: from; ring/burst: centre). */
  pos: Vector3;
  /** World direction (arc/muzzle). */
  dir: Vector3;
  /** Ring radius (m). */
  radius: number;
}

/** Effect of each attack / ability by class and slot; `radius` for area effects (m). */
export interface AbilityFx {
  kind: FxKind;
  color: number;
  radius: number;
  /** Area effects land at the crosshair point, the rest at the hero. */
  atAim: boolean;
}

const A = HERO_ABILITIES;
export const ABILITY_FX: Record<HeroClass, Record<'LMB' | 'Q' | 'E' | 'R', AbilityFx>> = {
  knight: {
    LMB: { kind: 'arc', color: 0xdfe6f0, radius: A.knight.sword.range, atAim: false },
    Q: { kind: 'arc', color: 0x9ec7ff, radius: A.knight.shieldBash.range, atAim: false },
    E: { kind: 'ring', color: 0xffc04d, radius: A.knight.warCry.radius, atAim: false },
    R: { kind: 'burst', color: 0xffffff, radius: 2, atAim: false },
  },
  archer: {
    LMB: { kind: 'muzzle', color: 0xffe9a8, radius: 0.3, atAim: false },
    Q: { kind: 'muzzle', color: 0xffe9a8, radius: 0.5, atAim: false },
    E: { kind: 'muzzle', color: 0xff7a2e, radius: 0.5, atAim: false },
    R: { kind: 'ring', color: 0xffe9a8, radius: A.archer.arrowRain.radius, atAim: true },
  },
  mage: {
    LMB: { kind: 'muzzle', color: 0x9a6bff, radius: 0.3, atAim: false },
    Q: { kind: 'burst', color: 0xff6a1f, radius: A.mage.fireball.radius, atAim: true },
    E: { kind: 'ring', color: 0x7fd6ff, radius: A.mage.iceBlast.radius, atAim: true },
    R: { kind: 'ring', color: 0xff3d1f, radius: A.mage.meteor.radius, atAim: true },
  },
  thief: {
    LMB: { kind: 'arc', color: 0xc9ffd2, radius: A.thief.dagger.range, atAim: false },
    Q: { kind: 'burst', color: 0x8fa3b8, radius: 1.2, atAim: false },
    E: { kind: 'burst', color: 0xb78cff, radius: 1.5, atAim: false },
    R: { kind: 'ring', color: 0x555566, radius: 3, atAim: false },
  },
};

const ADD = { transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide };

interface Live {
  obj: Mesh;
  born: number;
  life: number;
  grow: number;
  mat: MeshBasicMaterial;
}

/** Local effects: short-lived additive meshes in the scene. */
export class HeroFx {
  private live: Live[] = [];
  private readonly ringGeo = new RingGeometry(0.85, 1, 40);
  private readonly sphere = new SphereGeometry(1, 12, 8);
  private readonly arcGeo = new RingGeometry(0.4, 1, 24, 1, -Math.PI / 3, (Math.PI * 2) / 3);

  constructor(private readonly scene: Scene) {}

  play(s: FxSpec, now: number): void {
    const mat = new MeshBasicMaterial({ color: s.color, opacity: 0.85, ...ADD });
    let obj: Mesh;
    let grow = 1.2;
    switch (s.kind) {
      case 'ring': {
        obj = new Mesh(this.ringGeo, mat);
        obj.rotation.x = -Math.PI / 2;
        obj.position.copy(s.pos).setY(s.pos.y + 0.15);
        obj.scale.setScalar(s.radius * 0.3);
        grow = 3.3;
        break;
      }
      case 'burst': {
        obj = new Mesh(this.sphere, mat);
        obj.position.copy(s.pos);
        obj.scale.setScalar(s.radius * 0.3);
        grow = 3;
        break;
      }
      case 'muzzle': {
        obj = new Mesh(this.sphere, mat);
        obj.position.copy(s.pos).addScaledVector(s.dir, 0.8);
        obj.scale.setScalar(s.radius * 0.5);
        grow = 2;
        break;
      }
      default: {
        // A swing arc in front of the hero, flat to the camera's facing.
        obj = new Mesh(this.arcGeo, mat);
        obj.position.copy(s.pos).addScaledVector(s.dir, 0.9);
        obj.lookAt(obj.position.clone().add(s.dir));
        obj.scale.setScalar(Math.max(0.8, s.radius * 0.7));
        grow = 1.4;
      }
    }
    this.scene.add(obj);
    this.live.push({ obj, born: now, life: HERO_VIEW.fxSeconds * 1000, grow, mat });
  }

  update(now: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const f = this.live[i]!;
      const t = (now - f.born) / f.life;
      if (t >= 1) {
        this.scene.remove(f.obj);
        f.mat.dispose();
        this.live.splice(i, 1);
        continue;
      }
      f.mat.opacity = 0.85 * (1 - t);
      f.obj.scale.multiplyScalar(1 + (f.grow - 1) * 0.04);
    }
  }

  get count(): number {
    return this.live.length;
  }

  dispose(): void {
    for (const f of this.live) {
      this.scene.remove(f.obj);
      f.mat.dispose();
    }
    this.live = [];
    this.ringGeo.dispose();
    this.sphere.dispose();
    this.arcGeo.dispose();
  }
}

const mat = (c: number): Material => new MeshStandardMaterial({ color: c, roughness: 0.7 });

/** First-person weapon placeholder, a child of the camera. */
export class ViewModel {
  readonly group = new Group();
  private readonly parts: { dispose(): void }[] = [];
  /** Swing progress 0..1 (1 = at rest). */
  private swing = 1;

  constructor(
    private readonly camera: Camera,
    heroClass: HeroClass,
  ) {
    const add = (g: BoxGeometry | CylinderGeometry | SphereGeometry, c: number): Mesh => {
      const m = new Mesh(g, mat(c));
      m.castShadow = false;
      this.group.add(m);
      this.parts.push(g, m.material as Material);
      return m;
    };
    switch (heroClass) {
      case 'knight': {
        const blade = add(new BoxGeometry(0.07, 0.9, 0.025), 0xc9d2de);
        blade.position.set(0.32, -0.1, -0.7);
        blade.rotation.x = -0.35;
        const guard = add(new BoxGeometry(0.28, 0.05, 0.05), 0x8a6a3c);
        guard.position.set(0.32, -0.5, -0.6);
        break;
      }
      case 'archer': {
        const bow = add(new CylinderGeometry(0.02, 0.02, 0.9, 8), 0x7a5230);
        bow.position.set(-0.3, -0.15, -0.7);
        bow.rotation.z = 0.15;
        break;
      }
      case 'mage': {
        const staff = add(new CylinderGeometry(0.03, 0.03, 1.1, 8), 0x5a3d7a);
        staff.position.set(0.32, -0.2, -0.65);
        staff.rotation.x = -0.25;
        const orb = add(new SphereGeometry(0.09, 12, 8), 0x9a6bff);
        orb.position.set(0.32, 0.35, -0.8);
        break;
      }
      case 'thief': {
        const d1 = add(new BoxGeometry(0.04, 0.35, 0.015), 0xd7e0ea);
        d1.position.set(0.28, -0.2, -0.55);
        d1.rotation.x = -0.4;
        const d2 = add(new BoxGeometry(0.04, 0.35, 0.015), 0xd7e0ea);
        d2.position.set(-0.28, -0.2, -0.55);
        d2.rotation.x = -0.4;
        break;
      }
    }
    camera.add(this.group);
  }

  /** Starts the attack animation. */
  attack(): void {
    this.swing = 0;
  }

  update(dt: number, moving: boolean, now: number): void {
    this.swing = Math.min(1, this.swing + dt / 0.3);
    const s = Math.sin(this.swing * Math.PI);
    const bob = moving ? Math.sin(now * 0.009) * 0.012 : 0;
    this.group.position.set(0, bob, 0);
    this.group.rotation.set(-s * 0.9, s * 0.4, 0);
  }

  dispose(): void {
    this.camera.remove(this.group);
    for (const p of this.parts) p.dispose();
  }
}
