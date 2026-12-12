/**
 * Pooled particles (P13-5): two `Points` layers (normal blending for smoke / dust / debris,
 * additive for fire / magic / glow) with per-particle size, colour and alpha fading. A fixed
 * pool per layer; emitting past the pool recycles the oldest slot.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Scene,
} from 'three';

const _c1 = new Color();
const _c2 = new Color();

export interface Emit {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Random velocity spread per axis (m/s). */
  spread?: number;
  /** Extra position jitter (m). */
  jitter?: number;
  life: number;
  size: number;
  /** Size multiplier at the end of life. */
  grow?: number;
  color: number;
  color2?: number;
  alpha?: number;
  /** Gravity (m/s², negative = falls) and drag (1/s). */
  gravity?: number;
  drag?: number;
}

const VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uScale;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(0.1, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0 || vAlpha <= 0.002) discard;
    float a = vAlpha * (1.0 - d * d);
    gl_FragColor = vec4(vColor, a);
  }
`;

class Layer {
  readonly points: Points;
  private readonly pos: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly col: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly age: Float32Array;
  private readonly p0: Float32Array; // size0, grow, alpha0, gravity
  private readonly p1: Float32Array; // drag, c2r, c2g, c2b
  private readonly c1: Float32Array;
  private next = 0;
  private touched = false;
  alive = 0;
  readonly material: ShaderMaterial;

  constructor(
    readonly cap: number,
    additive: boolean,
  ) {
    this.pos = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.alpha = new Float32Array(cap);
    this.col = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.age = new Float32Array(cap).fill(1e9);
    this.p0 = new Float32Array(cap * 4);
    this.p1 = new Float32Array(cap * 4);
    this.c1 = new Float32Array(cap * 3);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(35048));
    g.setAttribute('aSize', new BufferAttribute(this.size, 1).setUsage(35048));
    g.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1).setUsage(35048));
    g.setAttribute('aColor', new BufferAttribute(this.col, 3).setUsage(35048));
    this.material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: { uScale: { value: 600 } },
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.name = additive ? 'fx_add' : 'fx_norm';
  }

  emit(e: Emit): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const j = e.jitter ?? 0;
    const s = e.spread ?? 0;
    const r = (): number => Math.random() * 2 - 1;
    this.pos[i * 3] = e.x + r() * j;
    this.pos[i * 3 + 1] = e.y + r() * j * 0.5;
    this.pos[i * 3 + 2] = e.z + r() * j;
    this.vel[i * 3] = (e.vx ?? 0) + r() * s;
    this.vel[i * 3 + 1] = (e.vy ?? 0) + r() * s;
    this.vel[i * 3 + 2] = (e.vz ?? 0) + r() * s;
    this.life[i] = e.life;
    this.age[i] = 0;
    const c1 = _c1.set(e.color);
    const c2 = _c2.set(e.color2 ?? e.color);
    this.touched = true;
    this.points.visible = true;
    this.c1.set([c1.r, c1.g, c1.b], i * 3);
    this.p0.set([e.size, e.grow ?? 1, e.alpha ?? 0.8, e.gravity ?? 0], i * 4);
    this.p1.set([e.drag ?? 0, c2.r, c2.g, c2.b], i * 4);
  }

  update(dt: number): void {
    // Idle layer: nothing alive and nothing emitted since the last pass (skips the loop and uploads).
    if (!this.touched) return;
    let alive = 0;
    for (let i = 0; i < this.cap; i++) {
      const age = this.age[i]!;
      if (age >= this.life[i]!) {
        this.alpha[i] = 0;
        continue;
      }
      const a = age + dt;
      this.age[i] = a;
      if (a >= this.life[i]!) {
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      const k = a / this.life[i]!;
      const drag = Math.exp(-this.p1[i * 4]! * dt);
      this.vel[i * 3] = this.vel[i * 3]! * drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1]! * drag + this.p0[i * 4 + 3]! * dt;
      this.vel[i * 3 + 2] = this.vel[i * 3 + 2]! * drag;
      this.pos[i * 3] = this.pos[i * 3]! + this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! + this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + this.vel[i * 3 + 2]! * dt;
      this.size[i] = this.p0[i * 4]! * (1 + (this.p0[i * 4 + 1]! - 1) * k);
      this.alpha[i] = this.p0[i * 4 + 2]! * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
      for (let c = 0; c < 3; c++) {
        this.col[i * 3 + c] =
          this.c1[i * 3 + c]! + (this.p1[i * 4 + 1 + c]! - this.c1[i * 3 + c]!) * k;
      }
    }
    this.alive = alive;
    if (alive === 0) {
      this.touched = false;
      this.points.visible = false; // no draw call while idle
    }
    const g = this.points.geometry;
    for (const n of ['position', 'aSize', 'aAlpha', 'aColor']) {
      (g.getAttribute(n) as BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}

export class Particles {
  private readonly norm: Layer;
  private readonly add: Layer;

  constructor(
    scene: Scene,
    cap: number,
    /** Share of emits kept (0..1): low presets draw fewer particles. */
    private readonly density = 1,
  ) {
    this.norm = new Layer(Math.floor(cap * 0.5), false);
    this.add = new Layer(Math.floor(cap * 0.5), true);
    scene.add(this.norm.points, this.add.points);
  }

  /** Smoke, dust, debris (normal blending). */
  smoke(e: Emit): void {
    if (this.density < 1 && Math.random() > this.density) return;
    this.norm.emit(e);
  }

  /** Fire, sparks, magic (additive blending). */
  glow(e: Emit): void {
    if (this.density < 1 && Math.random() > this.density) return;
    this.add.emit(e);
  }

  /** Point-size scale from the viewport (px) and camera fov so sizes are in metres. */
  setView(heightPx: number, fovDeg: number): void {
    const s = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    this.norm.material.uniforms.uScale!.value = s;
    this.add.material.uniforms.uScale!.value = s;
  }

  update(dt: number): void {
    this.norm.update(dt);
    this.add.update(dt);
  }

  get alive(): number {
    return this.norm.alive + this.add.alive;
  }

  dispose(): void {
    this.norm.dispose();
    this.add.dispose();
  }
}
