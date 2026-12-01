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
      c.copy(COL.grass).lerp(COL.grassDry, rng.next() * 0.35);
      if (forest) c.lerp(COL.forest, (forest / 4) * 0.6);
      if (deploy) c.lerp(COL.deploy, (deploy / 4) * 0.5);
      if (inside) c.lerp(COL.court, inside / 4);
      if (road > 0) c.lerp(COL.road, road * 0.85);
      if (slope > 0.9) c.lerp(COL.rock, Math.min(1, (slope - 0.9) / 1.2));
      if (moat) c.lerp(COL.mud, moat / 4);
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
  return new MeshStandardMaterial({
    color: 0x2d5a6a,
    roughness: 0.15,
    metalness: 0.2,
    transparent: true,
    opacity: 0.82,
  });
}
