/**
 * Commander overlays (TECH_PLAN §11.4): build ghost (validity colours), route highlight (glowing
 * lines), ability target ring, selection rings, order markers, wave banners (DEF) and the
 * tunnel head / exit warning.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineBasicMaterial,
  LineSegments,
  CatmullRomCurve3,
  CircleGeometry,
  DataTexture,
  PlaneGeometry,
  RGBAFormat,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type Scene,
} from 'three';
import { markerLook, markerShape, type Marker } from '../game/markers';
import type { LineSeg } from '../game/orderTracker';
import {
  CLIENT,
  ROUTE_IDS,
  sampleHeight,
  type BuiltMap,
  type FormationPreset,
  type Rect,
  type RouteId,
  type UnitRole,
  type Vec2,
} from '@siege/shared';

export interface GhostPiece {
  rect: Rect;
  layer: 0 | 1;
  ok: boolean;
  height: number;
}

/** K3: slots of the dragged formation line (world metres) with the role of the unit for each. */
export interface FormationGhost {
  p0: Vec2;
  p1: Vec2;
  preset: FormationPreset;
  slots: { x: number; z: number; role: UnitRole }[];
}

export interface RingSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  own: boolean;
}

const OK_COLOR = 0x3ddc6a;
const BAD_COLOR = 0xe23b3b;

function polyCurve(map: BuiltMap, line: readonly Vec2[], lift: number): CatmullRomCurve3 {
  const pts: Vector3[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
    for (let k = 0; k < steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps;
      const z = a.z + ((b.z - a.z) * k) / steps;
      pts.push(new Vector3(x, sampleHeight(map, x, z) + lift, z));
    }
  }
  const last = line[line.length - 1]!;
  pts.push(new Vector3(last.x, sampleHeight(map, last.x, last.z) + lift, last.z));
  return new CatmullRomCurve3(pts, false, 'catmullrom', 0);
}

export class Overlays {
  readonly group = new Group();
  private readonly okMat = new MeshBasicMaterial({
    color: OK_COLOR,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  private readonly badMat = new MeshBasicMaterial({
    color: BAD_COLOR,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  private readonly box = new BoxGeometry(1, 1, 1);
  private ghosts: Mesh[] = [];
  private fSlots: Mesh[] = [];
  private readonly fLine: Mesh;
  private readonly fFront: Mesh;
  /** Role shapes: melee disc, ranged triangle, siege / support square. */
  private readonly roleGeo: Record<UnitRole, CircleGeometry> = {
    melee: new CircleGeometry(0.5, 20),
    ranged: new CircleGeometry(0.6, 3),
    siege: new CircleGeometry(0.62, 4),
    support: new CircleGeometry(0.62, 4),
  };
  private readonly routes = new Map<RouteId, Mesh>();
  private readonly routeMat = new MeshBasicMaterial({
    color: 0xffd36b,
    transparent: true,
    opacity: 0.7,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  private readonly ringGeo = new RingGeometry(0.82, 1, 40);
  private readonly ownRingMat = new MeshBasicMaterial({
    color: CLIENT.ownColor,
    side: DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  private readonly enemyRingMat = new MeshBasicMaterial({
    color: CLIENT.enemyColor,
    side: DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  private rings: Mesh[] = [];
  private readonly abilityRing: Mesh;
  private readonly abilityOk = new MeshBasicMaterial({
    color: 0xffa040,
    side: DoubleSide,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  /** K1: one pooled ring + crosshair per live marker (own material: colour and fade differ). */
  private markers: { group: Group; ring: Mesh; cross: Group; mat: MeshBasicMaterial }[] = [];
  /** K2: order lines (positions + colours, grown on demand). */
  private readonly lines: LineSegments;
  private lineCap = 0;
  /** Cost of the last `setRings` / `setOrderLines` / `setFormationGhost` calls (ms), K10. */
  readonly cost = { rings: 0, lines: 0, ghost: 0 };
  private readonly flagMat = new MeshBasicMaterial({ color: CLIENT.enemyColor });
  private readonly poleGeo = new CylinderGeometry(0.15, 0.15, 6, 6);
  private readonly flagGeo = new BoxGeometry(2.2, 1.4, 0.1);
  private readonly arrowGeo = new ConeGeometry(0.9, 2.4, 8);
  private banners: Group[] = [];
  private readonly tunnelHead: Mesh;
  private readonly tunnelPath: Mesh;
  private tunnelKey = '';
  private readonly lineMat: LineBasicMaterial;
  private readonly crossGeo = new BoxGeometry(1.6, 0.06, 0.16);
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    scene: Scene,
    private readonly map: BuiltMap,
  ) {
    this.group.name = 'overlays';
    scene.add(this.group);
    for (const id of ROUTE_IDS) {
      const curve = polyCurve(map, map.def.routes[id], 0.5);
      const geo = new TubeGeometry(curve, Math.max(16, curve.points.length * 2), 0.6, 6, false);
      const mesh = new Mesh(geo, this.routeMat);
      mesh.visible = false;
      mesh.name = `routeHighlight${id}`;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.routes.set(id, mesh);
      this.disposables.push(geo);
    }
    this.abilityRing = new Mesh(this.ringGeo, this.abilityOk);
    this.abilityRing.rotation.x = -Math.PI / 2;
    this.abilityRing.visible = false;
    this.abilityRing.renderOrder = 6;
    this.group.add(this.abilityRing);
    this.fLine = new Mesh(this.box, this.okMat);
    this.fLine.visible = false;
    this.fLine.renderOrder = 7;
    this.fFront = new Mesh(this.arrowGeo, this.okMat);
    this.fFront.visible = false;
    this.fFront.renderOrder = 7;
    this.group.add(this.fLine, this.fFront);
    this.lineMat = new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 });
    this.lines = new LineSegments(new BufferGeometry(), this.lineMat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 6;
    this.lines.visible = false;
    this.group.add(this.lines);
    const red = new MeshBasicMaterial({ color: BAD_COLOR, transparent: true, opacity: 0.85 });
    const headGeo = new SphereGeometry(1.2, 12, 8);
    this.tunnelHead = new Mesh(headGeo, red);
    this.tunnelHead.visible = false;
    // The dug part of the tunnel; its geometry is rebuilt as the dig head moves (see drawTunnel).
    this.tunnelPath = new Mesh(new BufferGeometry(), red);
    this.tunnelPath.visible = false;
    this.group.add(this.tunnelHead, this.tunnelPath);
    this.disposables.push(
      this.okMat,
      this.badMat,
      this.box,
      this.routeMat,
      this.ringGeo,
      this.ownRingMat,
      this.enemyRingMat,
      this.abilityOk,
      this.flagMat,
      this.lineMat,
      this.lines.geometry,
      this.crossGeo,
      this.poleGeo,
      this.flagGeo,
      this.arrowGeo,
      ...Object.values(this.roleGeo),
      red,
      headGeo,
    );
  }

  private zoneMesh: Mesh | null = null;
  private zoneMask = 0;

  /** C4-1: highlights the ground cells where the placed type is allowed (`Zone` bitmask, 0 = off). */
  setZones(mask: number): void {
    if (mask === this.zoneMask) return;
    this.zoneMask = mask;
    if (!mask) {
      if (this.zoneMesh) this.zoneMesh.visible = false;
      return;
    }
    const N = this.map.size;
    const data = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      if (this.map.zones[i]! & mask) {
        data[i * 4] = 0x6f;
        data[i * 4 + 1] = 0xd0;
        data[i * 4 + 2] = 0x6a;
        data[i * 4 + 3] = 70;
      }
    }
    const tex = new DataTexture(data, N, N, RGBAFormat);
    tex.needsUpdate = true;
    if (!this.zoneMesh) {
      const m = new Mesh(
        new PlaneGeometry(N, N),
        new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(N / 2, 0.2, N / 2);
      m.renderOrder = 6;
      m.name = 'zoneHighlight';
      this.group.add(m);
      this.zoneMesh = m;
    } else {
      const mat = this.zoneMesh.material as MeshBasicMaterial;
      mat.map?.dispose();
      mat.map = tex;
      mat.needsUpdate = true;
    }
    this.zoneMesh.visible = true;
  }

  setGhost(pieces: readonly GhostPiece[] | null): void {
    const list = pieces ?? [];
    while (this.ghosts.length < list.length) {
      const m = new Mesh(this.box, this.okMat);
      m.renderOrder = 7;
      this.group.add(m);
      this.ghosts.push(m);
    }
    this.ghosts.forEach((m, i) => {
      const p = list[i];
      m.visible = !!p;
      if (!p) return;
      const w = p.rect.x1 - p.rect.x0;
      const d = p.rect.z1 - p.rect.z0;
      const cx = (p.rect.x0 + p.rect.x1) / 2;
      const cz = (p.rect.z0 + p.rect.z1) / 2;
      const base = p.layer === 1 ? this.map.wallWalkHeight : sampleHeight(this.map, cx, cz);
      const h = Math.max(0.3, p.height);
      m.material = p.ok ? this.okMat : this.badMat;
      m.scale.set(w, h, d);
      m.position.set(cx, base + h / 2, cz);
    });
  }

  setRoute(route: RouteId | null, now: number): void {
    for (const [id, m] of this.routes) m.visible = id === route;
    this.routeMat.opacity = 0.45 + 0.3 * Math.sin(now * 0.005);
  }

  setAbilityRing(p: { x: number; z: number; r: number } | null): void {
    this.abilityRing.visible = !!p;
    if (!p) return;
    this.abilityRing.scale.setScalar(p.r);
    this.abilityRing.position.set(p.x, sampleHeight(this.map, p.x, p.z) + 0.3, p.z);
  }

  setRings(specs: readonly RingSpec[]): void {
    const t0 = performance.now();
    this.setRings1(specs);
    this.cost.rings = performance.now() - t0;
  }

  private setRings1(specs: readonly RingSpec[]): void {
    while (this.rings.length < specs.length) {
      const m = new Mesh(this.ringGeo, this.ownRingMat);
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 6;
      this.group.add(m);
      this.rings.push(m);
    }
    this.rings.forEach((m, i) => {
      const s = specs[i];
      m.visible = !!s;
      if (!s) return;
      m.material = s.own ? this.ownRingMat : this.enemyRingMat;
      m.scale.setScalar(s.r);
      m.position.set(s.x, s.y + 0.12, s.z);
    });
  }

  /** K3: the line, the facing arrow and one role-shaped slot per selected unit while dragging. */
  setFormationGhost(f: FormationGhost | null): void {
    const t0 = performance.now();
    this.setFormationGhost1(f);
    this.cost.ghost = performance.now() - t0;
  }

  private setFormationGhost1(f: FormationGhost | null): void {
    const list = f?.slots ?? [];
    while (this.fSlots.length < list.length) {
      const m = new Mesh(this.roleGeo.melee, this.okMat);
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 7;
      this.group.add(m);
      this.fSlots.push(m);
    }
    this.fSlots.forEach((m, i) => {
      const sl = list[i];
      m.visible = !!sl;
      if (!sl) return;
      m.geometry = this.roleGeo[sl.role];
      m.position.set(sl.x, sampleHeight(this.map, sl.x, sl.z) + 0.25, sl.z);
    });
    this.fLine.visible = !!f;
    this.fFront.visible = !!f;
    if (!f) return;
    const dx = f.p1.x - f.p0.x;
    const dz = f.p1.z - f.p0.z;
    const len = Math.hypot(dx, dz);
    const mx = (f.p0.x + f.p1.x) / 2;
    const mz = (f.p0.z + f.p1.z) / 2;
    const y = sampleHeight(this.map, mx, mz) + 0.3;
    this.fLine.position.set(mx, y, mz);
    this.fLine.scale.set(Math.max(len, 0.1), 0.05, 0.12);
    this.fLine.rotation.y = Math.atan2(-dz, dx);
    // Front = left of the drag direction seen from above (F1): (uz, -ux).
    const fx = len > 1e-6 ? dz / len : 0;
    const fz = len > 1e-6 ? -dx / len : -1;
    this.fFront.position.set(mx + fx * 1.6, y + 0.2, mz + fz * 1.6);
    this.fFront.rotation.set(0, Math.atan2(-fz, fx), -Math.PI / 2);
    this.fFront.scale.setScalar(0.6);
  }

  /** K1: order markers (ring, or crosshair for Attack), coloured by kind, grey when rejected. */
  setMarkers(list: readonly Marker[], now: number): void {
    while (this.markers.length < list.length) {
      const mat = new MeshBasicMaterial({
        color: 0xffffff,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
      });
      const group = new Group();
      const ring = new Mesh(this.ringGeo, mat);
      ring.rotation.x = -Math.PI / 2;
      const cross = new Group();
      const a = new Mesh(this.crossGeo, mat);
      const b = new Mesh(this.crossGeo, mat);
      b.rotation.y = Math.PI / 2;
      cross.add(a, b);
      group.add(ring, cross);
      for (const o of [ring, a, b]) o.renderOrder = 8;
      this.group.add(group);
      this.markers.push({ group, ring, cross, mat });
      this.disposables.push(mat);
    }
    this.markers.forEach((mk, i) => {
      const m = list[i];
      mk.group.visible = !!m;
      if (!m) return;
      const look = markerLook(m, now - m.at);
      mk.mat.color.setHex(look.color);
      mk.mat.opacity = look.opacity;
      const cross = markerShape(m.kind) === 'cross';
      mk.cross.visible = cross;
      mk.ring.visible = true;
      mk.group.scale.setScalar(look.scale * (cross ? 1.1 : 1));
      mk.group.position.set(m.x, sampleHeight(this.map, m.x, m.z) + CLIENT.orderLineLift, m.z);
    });
  }

  /** K2: thin order lines on the ground (one segment list per frame). */
  /** Order line segments drawn this frame (tests). */
  get lineCount(): number {
    return this.lines.visible ? this.lines.geometry.drawRange.count / 2 : 0;
  }

  setOrderLines(segs: readonly LineSeg[]): void {
    const t0 = performance.now();
    const n = segs.length;
    this.lines.visible = n > 0;
    if (n > 0) {
      if (n > this.lineCap) {
        this.lineCap = Math.max(n, this.lineCap * 2, 64);
        const g = this.lines.geometry;
        g.setAttribute('position', new BufferAttribute(new Float32Array(this.lineCap * 6), 3));
        g.setAttribute('color', new BufferAttribute(new Float32Array(this.lineCap * 6), 3));
      }
      const g = this.lines.geometry;
      const pos = g.getAttribute('position') as BufferAttribute;
      const col = g.getAttribute('color') as BufferAttribute;
      const pa = pos.array as Float32Array;
      const ca = col.array as Float32Array;
      const c = new Color();
      const lift = CLIENT.orderLineLift;
      for (let i = 0; i < n; i++) {
        const s = segs[i]!;
        const o = i * 6;
        pa[o] = s.x0;
        pa[o + 1] = sampleHeight(this.map, s.x0, s.z0) + lift;
        pa[o + 2] = s.z0;
        pa[o + 3] = s.x1;
        pa[o + 4] = sampleHeight(this.map, s.x1, s.z1) + lift;
        pa[o + 5] = s.z1;
        c.setHex(s.color);
        ca[o] = ca[o + 3] = c.r;
        ca[o + 1] = ca[o + 4] = c.g;
        ca[o + 2] = ca[o + 5] = c.b;
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
      g.setDrawRange(0, n * 2);
    }
    this.cost.lines = performance.now() - t0;
  }

  /** DEF wave banners with an arrow along the route (TECH_PLAN §5.7). */
  setBanners(list: readonly { route: RouteId; x: number; z: number }[]): void {
    while (this.banners.length < list.length) {
      const g = new Group();
      const pole = new Mesh(this.poleGeo, this.flagMat);
      pole.position.y = 3;
      const flag = new Mesh(this.flagGeo, this.flagMat);
      flag.position.set(1.1, 5.2, 0);
      const arrow = new Mesh(this.arrowGeo, this.flagMat);
      arrow.name = 'arrow';
      arrow.rotation.z = -Math.PI / 2;
      arrow.position.set(2.5, 0.8, 0);
      const arrowPivot = new Group();
      arrowPivot.name = 'arrowPivot';
      arrowPivot.add(arrow);
      g.add(pole, flag, arrowPivot);
      this.group.add(g);
      this.banners.push(g);
    }
    this.banners.forEach((g, i) => {
      const b = list[i];
      g.visible = !!b;
      if (!b) return;
      g.position.set(b.x, sampleHeight(this.map, b.x, b.z), b.z);
      const dir = routeDirection(this.map.def.routes[b.route], b.x, b.z);
      const pivot = g.getObjectByName('arrowPivot');
      if (pivot) pivot.rotation.y = Math.atan2(-dir.z, dir.x);
    });
  }

  setTunnel(t: { x: number; z: number; open: boolean } | null): void {
    this.tunnelPath.visible = !!t;
    this.tunnelHead.visible = !!t && !t.open;
    if (!t) return;
    this.tunnelHead.position.set(t.x, sampleHeight(this.map, t.x, t.z) + 0.6, t.z);
    this.drawTunnel(t);
  }

  /**
   * Draws the tunnel up to the dig head only. The exit is random per round and secret, so the
   * line follows the public entrance route, then the head (on the final leg once past its bend).
   */
  private drawTunnel(head: { x: number; z: number }): void {
    const key = `${Math.round(head.x * 2)},${Math.round(head.z * 2)}`;
    if (key === this.tunnelKey) return;
    this.tunnelKey = key;
    const path = this.map.def.tunnelPath;
    let seg = -1;
    for (let j = 0; j + 1 < path.length; j++) {
      const a = path[j]!;
      const b = path[j + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz || 1;
      const f = Math.max(0, Math.min(1, ((head.x - a.x) * dx + (head.z - a.z) * dz) / len2));
      if (Math.hypot(a.x + dx * f - head.x, a.z + dz * f - head.z) < 0.5) {
        seg = j;
        break;
      }
    }
    const pts = seg >= 0 ? [...path.slice(0, seg + 1), head] : [...path, head];
    this.tunnelPath.geometry.dispose();
    this.tunnelPath.geometry = new TubeGeometry(polyCurve(this.map, pts, 0.3), 48, 0.4, 5, false);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.tunnelPath.geometry.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

/** Unit direction of the route at the point nearest to (x, z), towards the route end. */
export function routeDirection(
  line: readonly Vec2[],
  x: number,
  z: number,
): { x: number; z: number } {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  const a = line[best]!;
  const b = line[best + 1] ?? a;
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
}
