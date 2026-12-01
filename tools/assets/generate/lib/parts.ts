/**
 * Shared part library for generated models (TECH_PLAN §14.3): bevelled box, tapered cylinder,
 * lathe, extrude-from-shape, stone-block wall, plank, rope, cloth banner, crystal.
 * Every helper returns a non-indexed BufferGeometry with `position`, `normal` and a per-vertex
 * `color` attribute (flat colour with a small vertical shade), 1 unit = 1 m, built around the
 * origin as documented per helper. Materials are named by `Builder` (see builder.ts).
 */
import type {
  BufferGeometry} from 'three';
import {
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  Euler,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from './rng';

export type Geo = BufferGeometry;

/** Normalises a geometry: non-indexed, no uv, vertex colour from `color` with a vertical shade. */
export function finish(g: Geo, color: number, shade = 0.18): Geo {
  const n = g.index ? g.toNonIndexed() : g.clone();
  n.deleteAttribute('uv');
  n.deleteAttribute('uv1');
  const pos = n.getAttribute('position');
  n.computeBoundingBox();
  const bb = n.boundingBox!;
  const span = Math.max(1e-6, bb.max.y - bb.min.y);
  const r = ((color >> 16) & 255) / 255;
  const gr = ((color >> 8) & 255) / 255;
  const b = (color & 255) / 255;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - bb.min.y) / span; // 0 bottom .. 1 top
    const k = 1 - shade + shade * t * 1.4;
    col[i * 3] = r * k;
    col[i * 3 + 1] = gr * k;
    col[i * 3 + 2] = b * k;
  }
  n.setAttribute('color', new Float32BufferAttribute(col, 3));
  return n;
}

const M = new Matrix4();
const Q = new Quaternion();
const E = new Euler();

/** Returns a copy of `g` moved to (x,y,z) and rotated (rx,ry,rz) (XYZ order) then scaled. */
export function at(
  g: Geo,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): Geo {
  const c = g.clone();
  Q.setFromEuler(E.set(rx, ry, rz, 'XYZ'));
  M.compose(new Vector3(x, y, z), Q, new Vector3(sx, sy, sz));
  c.applyMatrix4(M);
  return c;
}

/** Axis-aligned box centred on x/z, standing on y = 0. */
export function box(w: number, h: number, d: number, color: number, shade?: number): Geo {
  const g = new BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  return finish(g, color, shade);
}

/** Box with 45° chamfered vertical and horizontal edges (bevelled box), standing on y = 0. */
export function bevelBox(w: number, h: number, d: number, bevel: number, color: number): Geo {
  const b = Math.min(bevel, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const s = new Shape();
  const hw = w / 2 - b;
  const hh = h / 2 - b;
  s.moveTo(-hw, -hh);
  s.lineTo(hw, -hh);
  s.lineTo(hw, hh);
  s.lineTo(-hw, hh);
  s.closePath();
  const g = new ExtrudeGeometry(s, {
    depth: Math.max(0.001, d - 2 * b),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 1,
    steps: 1,
  });
  g.translate(0, 0, -(d - 2 * b) / 2);
  g.translate(0, h / 2, 0);
  return finish(g, color);
}

/** Cylinder / cone frustum standing on y = 0. */
export function cyl(
  rTop: number,
  rBot: number,
  h: number,
  color: number,
  seg = 8,
  shade?: number,
): Geo {
  const g = new CylinderGeometry(rTop, rBot, h, seg, 1);
  g.translate(0, h / 2, 0);
  return finish(g, color, shade);
}

/** Lathe of profile points (x = radius, y = height), standing on y = min(y). */
export function lathe(points: [number, number][], color: number, seg = 10): Geo {
  const g = new LatheGeometry(
    points.map(([x, y]) => new Vector2(x, y)),
    seg,
  );
  return finish(g, color);
}

/** Extrude a 2D outline (in the XY plane) by `depth` along Z, centred on Z. */
export function extrude(
  outline: [number, number][],
  depth: number,
  color: number,
  bevel = 0,
): Geo {
  const s = new Shape();
  outline.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const g = new ExtrudeGeometry(s, {
    depth: Math.max(0.001, depth - 2 * bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  });
  g.translate(0, 0, -(depth - 2 * bevel) / 2);
  return finish(g, color);
}

/** Low-poly sphere centred on the origin. */
export function ball(r: number, color: number, seg = 8): Geo {
  return finish(new SphereGeometry(r, seg, Math.max(4, seg - 3)), color);
}

/** A plank: long axis along Z, centred, standing on y = 0. */
export function plank(len: number, w: number, t: number, color: number): Geo {
  return box(w, t, len, color, 0.1);
}

/** A rope / thin rod from a to b (5-sided). */
export function rope(a: Vector3, b: Vector3, r: number, color: number): Geo {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r, r, len, 5, 1);
  const dir = b.clone().sub(a).normalize();
  Q.setFromUnitVectors(new Vector3(0, 1, 0), dir);
  M.compose(a.clone().add(b).multiplyScalar(0.5), Q, new Vector3(1, 1, 1));
  g.applyMatrix4(M);
  return finish(g, color, 0.05);
}

/** Cloth banner plane in the XY plane (hanging from y = 0 down to y = -h), slight wave on Z. */
export function banner(w: number, h: number, color: number, wave = 0.05): Geo {
  const g = new PlaneGeometry(w, h, 2, 3);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getY(i) * 3 + p.getX(i) * 2) * wave);
  g.translate(0, -h / 2, 0);
  g.computeVertexNormals();
  return finish(g, color, 0.1);
}

/** Elongated double-pyramid crystal, centred on y = h/2. */
export function crystal(r: number, h: number, color: number): Geo {
  const g = new OctahedronGeometry(1, 0);
  g.scale(r, h / 2, r);
  g.translate(0, h / 2, 0);
  return finish(g, color, 0.1);
}

/** A single stone block with jittered corners (never indexed, 12 triangles). */
function rubbleBlock(w: number, h: number, d: number, rnd: () => number, color: number): Geo {
  const g = new BoxGeometry(w, h, d);
  const p = g.getAttribute('position');
  const j = Math.min(w, h, d) * 0.12;
  const seen = new Map<string, Vector3>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)}|${p.getY(i).toFixed(3)}|${p.getZ(i).toFixed(3)}`;
    let o = seen.get(k);
    if (!o) {
      o = new Vector3((rnd() - 0.5) * j, (rnd() - 0.5) * j, (rnd() - 0.5) * j);
      seen.set(k, o);
    }
    p.setXYZ(i, p.getX(i) + o.x, p.getY(i) + o.y, p.getZ(i) + o.z);
  }
  g.computeVertexNormals();
  g.translate(0, h / 2, 0);
  return finish(g, color, 0.12);
}

export interface Block {
  geo: Geo;
  /** Course (row) index and column index, for damage stages and fracture clustering. */
  row: number;
  col: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
}

/**
 * Stone-block wall of size w × h × d standing on y = 0, centred on x/z. Courses are
 * `courseH` tall, alternate half-block offsets and use slightly varied stone colours.
 * `skip(row,col)` removes blocks (damage stages).
 */
export function stoneBlockWall(
  w: number,
  h: number,
  d: number,
  opts: {
    courseH?: number;
    blockW?: number;
    color?: number;
    seed?: number;
    skip?: (row: number, col: number, x: number, y: number) => boolean;
    shrink?: (row: number, col: number) => number;
  } = {},
): Block[] {
  const courseH = opts.courseH ?? 1;
  const blockW = opts.blockW ?? 1;
  const rnd = mulberry32(opts.seed ?? 1);
  const base = opts.color ?? 0x8d8a83;
  const rows = Math.max(1, Math.round(h / courseH));
  const ch = h / rows;
  const out: Block[] = [];
  for (let r = 0; r < rows; r++) {
    const off = r % 2 === 0 ? 0 : blockW / 2;
    const cols = Math.ceil((w + off) / blockW);
    for (let c = 0; c < cols; c++) {
      let x0 = -w / 2 + c * blockW - off;
      let x1 = x0 + blockW;
      x0 = Math.max(x0, -w / 2);
      x1 = Math.min(x1, w / 2);
      if (x1 - x0 < 0.2) continue;
      const cx = (x0 + x1) / 2;
      const y = r * ch;
      if (opts.skip?.(r, c, cx, y)) continue;
      const sh = opts.shrink?.(r, c) ?? 1;
      const v = 0.9 + rnd() * 0.2;
      const cr = (((base >> 16) & 255) * v) | 0;
      const cg = (((base >> 8) & 255) * v) | 0;
      const cb = ((base & 255) * v) | 0;
      const bw = (x1 - x0) * 0.97 * sh;
      const bh = ch * 0.96 * sh;
      const bd = d * (0.96 + rnd() * 0.04) * sh;
      const g = rubbleBlock(bw, bh, bd, rnd, (cr << 16) | (cg << 8) | cb);
      out.push({ geo: at(g, cx, y + ch * 0.02, 0), row: r, col: c, x: cx, y, z: 0, w: bw, h: bh });
    }
  }
  return out;
}

/** Crenel teeth along the x axis of a wall top at height y. */
export function crenels(
  w: number,
  d: number,
  y: number,
  color: number,
  n = Math.max(2, Math.round(w / 1.2)),
): Geo[] {
  const out: Geo[] = [];
  const pitch = w / n;
  for (let i = 0; i < n; i += 2) {
    out.push(at(box(pitch * 0.9, 0.7, d * 0.96, color), -w / 2 + pitch * (i + 0.5), y, 0));
  }
  return out;
}

export function merge(parts: Geo[]): Geo {
  const m = mergeGeometries(parts, false);
  if (!m) throw new Error('merge failed');
  return m;
}

export function triCount(g: Geo): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

export const DEG = Math.PI / 180;
