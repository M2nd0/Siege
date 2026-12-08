/**
 * Static castle geometry from the map data (TECH_PLAN §5.2): corner bastions, stairs, the
 * bridge, the tunnel entrance and cellar exit, and the route polylines as faint ground lines.
 * Wall segments, gates and the core are entities (they have HP) and come from the snapshot.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  type Material,
} from 'three';
import { fitStatic } from '../../assets/modelObject';
import { RENDER, ROUTE_IDS, sampleHeight, type BuiltMap, type RouteId } from '@siege/shared';

/** Height of the bastion model's masonry body (generator `castle.bastion`). */
const BASTION_BODY = 9.3;

export const ROUTE_COLORS: Record<RouteId, number> = {
  R1: 0xffc857,
  R2: 0x7fd1ff,
  R3: 0xc792ea,
};

export interface StaticCastle {
  group: Group;
  routeLines: Record<RouteId, Line>;
  dispose(): void;
}

export function buildStaticCastle(
  map: BuiltMap,
  patch: <M extends Material>(m: M) => M,
): StaticCastle {
  const group = new Group();
  group.name = 'staticCastle';
  const disposables: { dispose(): void }[] = [];
  const stone = patch(new MeshStandardMaterial({ color: 0x86827a, roughness: 0.9 }));
  const wood = patch(new MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.85 }));
  const dark = patch(new MeshStandardMaterial({ color: 0x1a1612, roughness: 1 }));
  disposables.push(stone, wood, dark);
  const add = (g: BufferGeometry, m: Material, x: number, y: number, z: number): Mesh => {
    disposables.push(g);
    const me = new Mesh(g, m);
    me.position.set(x, y, z);
    me.castShadow = true;
    me.receiveShadow = true;
    group.add(me);
    return me;
  };
  const H = map.wallWalkHeight;
  /** Adds a fitted model patched for fog of war; null when the model is not loaded. */
  const addModel = (
    id: string,
    w: number,
    d: number,
    h: number | null,
    x: number,
    y: number,
    z: number,
    ry = 0,
  ): boolean => {
    const f = fitStatic(id, w, d, h);
    if (!f) return false;
    f.obj.traverse((o) => {
      if (o instanceof Mesh) patch(o.material as Material);
    });
    f.obj.position.set(x, y, z);
    f.obj.rotation.y = ry;
    group.add(f.obj);
    return true;
  };
  // Bastions: masonry blocks up to the wall-walk with small crenels.
  for (const b of map.bastions) {
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    // The model's masonry body is 9.3 m tall: its top meets the wall-walk.
    if (
      addModel('castle.bastion', w, d, null, (b.x0 + b.x1) / 2, H - BASTION_BODY, (b.z0 + b.z1) / 2)
    )
      continue;
    add(new BoxGeometry(w, H + 2, d), stone, (b.x0 + b.x1) / 2, (H + 2) / 2 - 2, (b.z0 + b.z1) / 2);
    for (const [cx, cz] of [
      [b.x0 + 0.5, b.z0 + 0.5],
      [b.x1 - 0.5, b.z0 + 0.5],
      [b.x0 + 0.5, b.z1 - 0.5],
      [b.x1 - 0.5, b.z1 - 0.5],
    ] as const)
      add(new BoxGeometry(1, 1.2, 1), stone, cx, H + 0.6, cz);
  }
  // Stairs: a sloped block from the ground cell up to the wall-walk cell.
  const N = map.size;
  for (const s of map.stairs) {
    const gx = (s.ground % N) + 0.5;
    const gz = Math.floor(s.ground / N) + 0.5;
    const wx = (s.wall % N) + 0.5;
    const wz = Math.floor(s.wall / N) + 0.5;
    const flat = Math.hypot(wx - gx, wz - gz);
    // Visual ramp: long enough to read as steps (the sim link is cell to cell); its top end
    // meets the wall-walk cell and it runs back towards the ground cell.
    const run = Math.max(3, flat + 1.5, H * RENDER.stairsRunPerHeight);
    const ux = flat > 0 ? (wx - gx) / flat : 0;
    const uz = flat > 0 ? (wz - gz) / flat : 1;
    const cx = wx - ux * (run / 2 + 0.5);
    const cz = wz - uz * (run / 2 + 0.5);
    if (
      addModel(
        'castle.stairs',
        2.4,
        run,
        H + 0.4,
        cx,
        sampleHeight(map, cx, cz) - RENDER.wallSinkM,
        cz,
        Math.atan2(ux, uz),
      )
    )
      continue;
    const len = Math.hypot(wx - gx, wz - gz, H);
    const me = add(new BoxGeometry(1.2, 0.4, len), stone, (gx + wx) / 2, H / 2, (gz + wz) / 2);
    me.lookAt(wx, H, wz);
  }
  // Bridge over the moat. The model is built at the sim size: its deck covers the whole
  // walkable rect (8 m) and the rails and side facings stand just outside it (0.2 m a side);
  // its deck is lifted to ground level and the facings reach down into the moat.
  const br = map.def.bridge;
  const bridgeModel = addModel(
    'castle.bridge',
    br.x1 - br.x0 + 0.55,
    br.z1 - br.z0 + 0.4,
    null,
    (br.x0 + br.x1) / 2,
    RENDER.bridgeDeckTopM - RENDER.bridgeModelDeckM,
    (br.z0 + br.z1) / 2,
  );
  if (!bridgeModel)
    add(
      new BoxGeometry(br.x1 - br.x0 + 0.5, 0.4, br.z1 - br.z0),
      wood,
      (br.x0 + br.x1) / 2,
      0.05,
      (br.z0 + br.z1) / 2,
    );
  // Tunnel entrance (end of R3) and the cellar exit.
  const r3 = map.def.routes.R3;
  const ent = r3[r3.length - 1]!;
  add(new CylinderGeometry(2.2, 2.6, 0.6, 12), dark, ent.x, sampleHeight(map, ent.x, ent.z), ent.z);
  const ce = map.def.cellarExit;
  add(new BoxGeometry(2, 0.25, 2), wood, ce.x, 0.12, ce.z);
  // Route lines.
  const routeLines = {} as Record<RouteId, Line>;
  for (const id of ROUTE_IDS) {
    const pts: number[] = [];
    const line = map.def.routes[id];
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps;
        const z = a.z + ((b.z - a.z) * k) / steps;
        pts.push(x, sampleHeight(map, x, z) + 0.15, z);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts, 3));
    const m = new LineBasicMaterial({
      color: ROUTE_COLORS[id],
      transparent: true,
      opacity: 0.85,
    });
    disposables.push(g, m);
    const l = new Line(g, m);
    l.name = `route${id}`;
    group.add(l);
    routeLines[id] = l;
  }
  return {
    group,
    routeLines,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
