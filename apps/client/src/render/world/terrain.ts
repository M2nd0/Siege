/**
 * Terrain from the map heightfield (TECH_PLAN §5.2, §11.3) with a vertex-colour splat: grass,
 * forest floor, dirt roads along the routes, mud in the moat, rock on the hill slopes,
 * packed earth in the courtyard. A water plane fills the moat.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Material,
  type Texture,
} from 'three';
import { buildTerrainTexture, TERRAIN_TILE } from './terrainTexture';
import { worldTexture } from '../worldTextures';
import { CellFlag, createRng, distPointPolyline, ROUTE_IDS, type BuiltMap } from '@siege/shared';

const COL = {
  grass: new Color(0x4d6b33),
  grassDry: new Color(0x6b7a3e),
  forest: new Color(0x2f4424),
  road: new Color(0x7a6448),
  mud: new Color(0x3b3226),
  rock: new Color(0x6e6a63),
  court: new Color(0x8a7a5e),
  deploy: new Color(0x5e6b3a),
};

/** Per-cell road strength (0..1) for the route polylines and the tunnel approach. */
function roadMask(map: BuiltMap): Float32Array {
  const N = map.size;
  const mask = new Float32Array(N * N);
  const lines = ROUTE_IDS.map((r) => map.def.routes[r]);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      let d = Infinity;
      for (const l of lines) d = Math.min(d, distPointPolyline({ x: x + 0.5, z: z + 0.5 }, l));
      mask[z * N + x] = d < 2 ? 1 : d < 3.5 ? 1 - (d - 2) / 1.5 : 0;
    }
  }
  return mask;
}

export function buildTerrain(map: BuiltMap): {
  mesh: Mesh;
  geometry: BufferGeometry;
  texture: Texture;
} {
  const N = map.size;
  const V = N + 1;
  const pos = new Float32Array(V * V * 3);
  const col = new Float32Array(V * V * 3);
  const uv = new Float32Array(V * V * 2);
  const splat = new Float32Array(V * V * 4);
  const roads = roadMask(map);
  const rng = createRng(0x5eed);
  const c = new Color();
  const flagAt = (x: number, z: number): number =>
    map.cellFlags[Math.min(N - 1, Math.max(0, z)) * N + Math.min(N - 1, Math.max(0, x))]!;
  const h = (x: number, z: number): number =>
    map.heights[Math.min(V - 1, Math.max(0, z)) * V + Math.min(V - 1, Math.max(0, x))]!;
  for (let z = 0; z < V; z++) {
    for (let x = 0; x < V; x++) {
      const i = z * V + x;
      const y = h(x, z);
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      uv[i * 2] = x / TERRAIN_TILE;
      uv[i * 2 + 1] = z / TERRAIN_TILE;
      // Colour from the four adjacent cells.
      let moat = 0;
      let forest = 0;
      let inside = 0;
      let deploy = 0;
      let road = 0;
      for (const [dx, dz] of [
        [-1, -1],
        [0, -1],
        [-1, 0],
        [0, 0],
      ] as const) {
        const f = flagAt(x + dx, z + dz);
        if (f & CellFlag.MOAT) moat++;
        if (f & CellFlag.FOREST) forest++;
        if (f & CellFlag.INSIDE_OUTER) inside++;
        if (f & CellFlag.DEPLOY) deploy++;
        const cx = Math.min(N - 1, Math.max(0, x + dx));
        const cz = Math.min(N - 1, Math.max(0, z + dz));
        road = Math.max(road, roads[cz * N + cx]!);
      }
      const slope = Math.abs(h(x + 1, z) - h(x - 1, z)) + Math.abs(h(x, z + 1) - h(x, z - 1));
      // Splat weights (texture layers): dirt road, mud, rock, cobbled courtyard; grass = rest.
      const wRock = slope > 0.9 ? Math.min(1, (slope - 0.9) / 1.2) : 0;
      const wMud = moat / 4;
      const wCourt = inside / 4;
      const wRoad = road * 0.9;
      splat[i * 4] = wRoad * (1 - wMud);
      splat[i * 4 + 1] = wMud;
      splat[i * 4 + 2] = wRock * (1 - wMud);
      splat[i * 4 + 3] = wCourt * (1 - wRoad) * (1 - wMud);
      // Vertex colour: a tint over the textures (forest floor darker, dry patches, deploy zone).
      c.setRGB(1, 1, 1).lerp(COL.grassDry, rng.next() * 0.15);
      if (forest) c.lerp(COL.forest, (forest / 4) * 0.45);
      if (deploy) c.lerp(COL.deploy, (deploy / 4) * 0.2);
      const n = 0.92 + rng.next() * 0.12;
      col[i * 3] = c.r * n;
      col[i * 3 + 1] = c.g * n;
      col[i * 3 + 2] = c.b * n;
    }
  }
  const idx = new Uint32Array(N * N * 6);
  let k = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const a = z * V + x;
      const b = a + 1;
      const d = a + V;
      const e = d + 1;
      idx[k++] = a;
      idx[k++] = d;
      idx[k++] = b;
      idx[k++] = b;
      idx[k++] = d;
      idx[k++] = e;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setAttribute('splat', new BufferAttribute(splat, 4));
  g.setIndex(new BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const texture = buildTerrainTexture();
  const m = new MeshStandardMaterial({
    vertexColors: true,
    map: texture,
    roughness: 0.95,
    metalness: 0,
  });
  splatMaterial(m);
  const mesh = new Mesh(g, m);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return { mesh, geometry: g, texture };
}

/** Water surface over the moat (a plane at −1.2 m clipped to the castle surroundings). */
export function buildMoatWater(map: BuiltMap, material: Material): Mesh {
  const r = map.def.outerWall.rect;
  const w = map.def.moat.width;
  const size = { x: r.x1 - r.x0 + 2 * w + 2, z: r.z1 - r.z0 + 2 * w + 2 };
  const g = new PlaneGeometry(size.x, size.z);
  g.rotateX(-Math.PI / 2);
  const mesh = new Mesh(g, material);
  mesh.position.set((r.x0 + r.x1) / 2, map.def.moat.depthY * 0.6, (r.z0 + r.z1) / 2);
  mesh.name = 'moatWater';
  mesh.receiveShadow = true;
  return mesh;
}

export function waterMaterial(): MeshStandardMaterial {
  const n = worldTexture('water_normal');
  n.repeat.set(24, 24);
  return new MeshStandardMaterial({
    normalMap: n,
    color: 0x2d5a6a,
    roughness: 0.15,
    metalness: 0.2,
    transparent: true,
    opacity: 0.82,
  });
}

/** World metres per repeat of the terrain layers. */
const LAYER_TILE = 6;

/** Texture splat (grass, dirt, mud, rock, cobble; ambientCG CC0) driven by the `splat` attribute. */
function splatMaterial(m: MeshStandardMaterial): void {
  const tex = {
    uGrass: worldTexture('grass'),
    uDirt: worldTexture('dirt'),
    uMud: worldTexture('mud'),
    uRock: worldTexture('rock'),
    uCobble: worldTexture('cobble'),
  };
  m.onBeforeCompile = (shader) => {
    for (const [k, t] of Object.entries(tex)) shader.uniforms[k] = { value: t };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec2 vGround;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSplat = splat;\nvGround = position.xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vSplat;
        varying vec2 vGround;
        uniform sampler2D uGrass, uDirt, uMud, uRock, uCobble;`,
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec2 g = vGround / ${LAYER_TILE.toFixed(1)};
          // Detail noise (the old procedural texture) breaks up the tiling.
          float detail = texture2D(map, vMapUv * 0.37).r * 1.15;
          vec4 w = clamp(vSplat, 0.0, 1.0);
          float wg = clamp(1.0 - w.x - w.y - w.z - w.w, 0.0, 1.0);
          vec3 c = texture2D(uGrass, g).rgb * wg
            + texture2D(uDirt, g * 0.8).rgb * w.x
            + texture2D(uMud, g * 0.7).rgb * w.y
            + texture2D(uRock, g * 0.5).rgb * w.z
            + texture2D(uCobble, g * 0.9).rgb * vec3(0.72, 0.68, 0.62) * w.w;
          c /= max(wg + w.x + w.y + w.z + w.w, 1e-3);
          diffuseColor.rgb *= c * detail;
        }`,
      );
  };
  m.customProgramCacheKey = () => 'splat';
}
