/**
 * Fog-of-war rendering (TECH_PLAN §11.3): the visibility grid becomes a small texture that
 * terrain, structure and tree shaders sample by world XZ. Never-seen areas render dark,
 * seen-but-not-visible areas desaturated at 50 % brightness. Entities absent from the snapshot
 * are not drawn at all (the entity renderer only draws what the snapshot contains).
 */
import {
  DataTexture,
  LinearFilter,
  RedFormat,
  UnsignedByteType,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { CLIENT } from '@siege/shared';

/** Texel values: visible / explored (seen earlier) / never seen. */
export const FOG_VISIBLE = 255;
export const FOG_EXPLORED = 128;
export const FOG_NEVER = 0;

/** Pure: fills `out` with texel values from the visibility and explored grids. */
export function fogTexels(vis: Uint8Array, explored: Uint8Array, out: Uint8Array): void {
  for (let i = 0; i < out.length; i++) {
    out[i] = vis[i] ? FOG_VISIBLE : explored[i] ? FOG_EXPLORED : FOG_NEVER;
  }
}

export class FogOfWar {
  texture: DataTexture;
  private data: Uint8Array;
  /** Where the texels are heading; `step` eases `data` towards it so the fog never pops. */
  private target: Uint8Array;
  private primed = false;
  private moving = false;
  private dim: number;
  /** Shared uniforms injected into every fogged material. */
  readonly uniforms: {
    uFogTex: { value: DataTexture };
    uFogMapSize: { value: number };
    uFogEnabled: { value: number };
  };
  private patched = new WeakSet<Material>();

  constructor(
    private readonly mapSize: number,
    dim = 128,
  ) {
    this.dim = dim;
    this.data = new Uint8Array(dim * dim).fill(FOG_VISIBLE);
    this.target = this.data.slice();
    this.texture = this.makeTexture();
    this.uniforms = {
      uFogTex: { value: this.texture },
      uFogMapSize: { value: mapSize },
      uFogEnabled: { value: 1 },
    };
  }

  private makeTexture(): DataTexture {
    const t = new DataTexture(this.data, this.dim, this.dim, RedFormat, UnsignedByteType);
    t.magFilter = LinearFilter;
    t.minFilter = LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  /** Updates the texture from the client's fog and explored grids. */
  update(vis: Uint8Array, explored: Uint8Array, dim: number): void {
    if (dim !== this.dim) {
      this.dim = dim;
      this.data = new Uint8Array(dim * dim);
      this.target = new Uint8Array(dim * dim);
      this.primed = false;
      this.texture.dispose();
      this.texture = this.makeTexture();
      this.uniforms.uFogTex.value = this.texture;
    }
    fogTexels(vis, explored, this.target);
    if (!this.primed) {
      // First grid of a round: show it as it is, fade only the changes after it.
      this.primed = true;
      this.data.set(this.target);
      this.texture.needsUpdate = true;
      return;
    }
    this.moving = true;
  }

  /** Fades the texels towards the latest grid (full black-to-visible in about 0.35 s). */
  step(dtSec: number): void {
    if (!this.moving) return;
    const maxStep = Math.max(1, Math.round(dtSec * 730));
    const d = this.data;
    const t = this.target;
    let changed = false;
    for (let i = 0; i < d.length; i++) {
      const diff = t[i]! - d[i]!;
      if (diff === 0) continue;
      d[i] = Math.abs(diff) <= maxStep ? t[i]! : d[i]! + Math.sign(diff) * maxStep;
      changed = true;
    }
    this.moving = changed;
    this.texture.needsUpdate = true;
  }

  setEnabled(on: boolean): void {
    this.uniforms.uFogEnabled.value = on ? 1 : 0;
  }

  /** Injects the fog sampling into a built-in lit material (idempotent). */
  patch<M extends Material>(m: M): M {
    if (this.patched.has(m)) return m;
    this.patched.add(m);
    const u = this.uniforms;
    const prev = m.onBeforeCompile.bind(m);
    m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
      prev(shader, renderer);
      shader.uniforms.uFogTex = u.uFogTex;
      shader.uniforms.uFogMapSize = u.uFogMapSize;
      shader.uniforms.uFogEnabled = u.uFogEnabled;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFowWorld;')
        .replace(
          '#include <fog_vertex>',
          `#include <fog_vertex>
          vec4 fowP = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            fowP = instanceMatrix * fowP;
          #endif
          vFowWorld = (modelMatrix * fowP).xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vFowWorld;
          uniform sampler2D uFogTex;
          uniform float uFogMapSize;
          uniform float uFogEnabled;`,
        )
        .replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          if (uFogEnabled > 0.5) {
            float fow = texture2D(uFogTex, vFowWorld.xz / uFogMapSize).r;
            float visK = smoothstep(0.6, 0.95, fow);
            float seenK = smoothstep(0.15, 0.45, fow);
            vec3 c = gl_FragColor.rgb;
            float lum = dot(c, vec3(0.299, 0.587, 0.114));
            vec3 seenC = mix(vec3(lum), c, ${CLIENT.fogSeenSaturation.toFixed(3)}) * ${CLIENT.fogSeenBrightness.toFixed(3)};
            vec3 neverC = c * ${CLIENT.fogNeverSeenBrightness.toFixed(3)};
            gl_FragColor.rgb = mix(mix(neverC, seenC, seenK), c, visK);
          }`,
        );
    };
    const prevKey = m.customProgramCacheKey.bind(m);
    m.customProgramCacheKey = () => `${prevKey()}|fow`;
    m.needsUpdate = true;
    return m;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
