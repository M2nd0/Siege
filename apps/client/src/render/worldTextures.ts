/**
 * Tiling CC0 world textures (ambientCG, see docs/CREDITS.md): loaded from
 * `/assets/textures/<name>.webp` (`_low` on the Low preset). Every texture starts as a 1×1 grey
 * pixel and is swapped in when its file arrives, so missing files keep the game playable with
 * the flat vertex colours.
 *
 * `patchMasonry` textures generated models in world space (triplanar): stone blocks on grey
 * vertex colours, planks on brown ones, roof tiles on a keep roof. World space keeps the
 * texel size constant on wall pieces that are stretched to their footprint.
 */
import {
  DataTexture,
  Texture,
  RepeatWrapping,
  SRGBColorSpace,
  LinearMipmapLinearFilter,
  LinearFilter,
  type Material,
  type MeshStandardMaterial,
  type WebGLProgramParametersWithUniforms,
} from 'three';

export const TEXTURE_NAMES = [
  'grass',
  'dirt',
  'mud',
  'rock',
  'cobble',
  'stonewall',
  'planks',
  'roof',
  'water_normal',
] as const;
export type TextureName = (typeof TEXTURE_NAMES)[number];

let low = false;
const cache = new Map<TextureName, Texture>();

/** Low preset: 512 px files. Call before the first `worldTexture`. */
export function setLowTextures(on: boolean): void {
  if (on !== low) disposeWorldTextures();
  low = on;
}

export function worldTexture(name: TextureName, base = '/assets'): Texture {
  let t = cache.get(name);
  if (t) return t;
  const grey = name === 'water_normal' ? [128, 128, 255, 255] : [150, 150, 150, 255];
  let tex: Texture;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = `rgb(${grey[0]},${grey[1]},${grey[2]})`;
      g.fillRect(0, 0, 1, 1);
    }
    tex = new Texture(c);
  } else tex = new DataTexture(new Uint8Array(grey), 1, 1);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  if (name !== 'water_normal') tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  t = tex;
  cache.set(name, t);
  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.onload = () => {
      tex.image = img;
      tex.generateMipmaps = true;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.anisotropy = low ? 1 : 4;
      tex.needsUpdate = true;
    };
    img.src = `${base}/textures/${name}${low ? '_low' : ''}.webp`;
  }
  return t;
}

export function disposeWorldTextures(): void {
  for (const t of cache.values()) t.dispose();
  cache.clear();
}

/** World metres per repeat. */
const TILE = { stone: 3, wood: 2, roof: 2.5 } as const;

/** Triplanar GLSL helper (world position, world normal). */
const TRIPLANAR = /* glsl */ `
vec3 triTex(sampler2D t, vec3 p, vec3 n, float tile) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= (w.x + w.y + w.z + 1e-4);
  vec3 a = texture2D(t, p.zy / tile).rgb;
  vec3 b = texture2D(t, p.xz / tile).rgb;
  vec3 c = texture2D(t, p.xy / tile).rgb;
  return a * w.x + b * w.y + c * w.z;
}`;

const patched = new WeakSet<Material>();

/**
 * Adds world-space texture detail to a vertex-coloured generated material. `roof` textures the
 * whole material with roof tiles (keep roof); otherwise stone or planks by vertex colour.
 */
export function patchMasonry(m: MeshStandardMaterial, roof = false): void {
  if (patched.has(m)) return;
  patched.add(m);
  const stone = worldTexture(roof ? 'roof' : 'stonewall');
  const wood = worldTexture('planks');
  const prev = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, r) => {
    prev(shader, r);
    shader.uniforms.uTexStone = { value: stone };
    shader.uniforms.uTexWood = { value: wood };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpNrm;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 tpP = vec4(transformed, 1.0);
        vec3 tpN = objectNormal;
        #ifdef USE_INSTANCING
          tpP = instanceMatrix * tpP;
          tpN = mat3(instanceMatrix) * tpN;
        #endif
        vTpPos = (modelMatrix * tpP).xyz;
        vTpNrm = normalize(mat3(modelMatrix) * tpN);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTpPos;
        varying vec3 vTpNrm;
        uniform sampler2D uTexStone;
        uniform sampler2D uTexWood;
        ${TRIPLANAR}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 n = normalize(vTpNrm);
          float woodK = ${roof ? '0.0' : 'smoothstep(0.04, 0.12, diffuseColor.r - diffuseColor.b)'};
          vec3 st = triTex(uTexStone, vTpPos, n, ${roof ? TILE.roof.toFixed(1) : TILE.stone.toFixed(1)});
          vec3 wd = woodK > 0.0 ? triTex(uTexWood, vTpPos, n, ${TILE.wood.toFixed(1)}) : st;
          // Stone keeps the authored grey (luminance detail); roof and planks keep their colour.
          ${roof ? '' : 'st = vec3(dot(st, vec3(0.299, 0.587, 0.114)));'}
          vec3 detail = mix(st, wd, woodK);
          // Texture as detail over the authored tone (mean ≈ 0.45 → ×1).
          diffuseColor.rgb *= clamp(mix(vec3(1.0), detail * 2.2, 0.9), 0.0, 2.0);
        }`,
      );
  };
  const prevKey = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${prevKey()}|tp${roof ? 'r' : 's'}`;
  m.needsUpdate = true;
}
