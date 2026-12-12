/**
 * Map document validation (MAP_EDITOR_PLAN D4). Used by the editor (live) and by the Worker
 * (authoritative on every write). Pure: the sim's rules are checked on the built map.
 */
import { MAP_LIMITS } from '../balance/maps';
import {
  buildMapDocument,
  mapDocumentBytes,
  migrateMapDocument,
  type MapDocument,
} from './document';
import type { Vec2 } from '../math';
import { CellFlag, type BuiltMap, type Rect } from './types';

export interface MapValidation {
  /** Errors block publishing and playtest. */
  errors: string[];
  /** Warnings are shown only. */
  warnings: string[];
}

const inRectHalfOpen = (p: Vec2, r: Rect): boolean =>
  p.x >= r.x0 && p.x < r.x1 && p.z >= r.z0 && p.z < r.z1;

const finitePoint = (p: Vec2 | undefined, size: number): boolean =>
  !!p &&
  Number.isFinite(p.x) &&
  Number.isFinite(p.z) &&
  p.x >= 0 &&
  p.z >= 0 &&
  p.x < size &&
  p.z < size;

const validRect = (r: Rect | undefined, size: number): boolean =>
  !!r &&
  [r.x0, r.z0, r.x1, r.z1].every(Number.isFinite) &&
  r.x0 >= 0 &&
  r.z0 >= 0 &&
  r.x1 <= size &&
  r.z1 <= size &&
  r.x0 < r.x1 &&
  r.z0 < r.z1;

/** Cell indices of a built map that are occupied by a structure. */
function structureCells(built: BuiltMap): Set<number> {
  const out = new Set<number>();
  for (const s of built.structures) for (const c of s.cells) out.add(c);
  return out;
}

/** Ground cells a unit can stand on: not moat, not indestructible, not under a structure. */
function walkable(built: BuiltMap, occupied: Set<number>, cell: number): boolean {
  const f = built.cellFlags[cell]!;
  return (f & (CellFlag.MOAT | CellFlag.STATIC_BLOCKED)) === 0 && !occupied.has(cell);
}

/** Is the core reachable from the deploy zone over ground? Structures count as passable (breachable). */
function coreReachable(built: BuiltMap): boolean {
  const N = built.size;
  const occupied = new Set<number>();
  const coreCells = new Set<number>();
  for (const s of built.structures) {
    if (s.type === 'core') for (const c of s.cells) coreCells.add(c);
  }
  const passable = (cell: number): boolean =>
    (built.cellFlags[cell]! & (CellFlag.MOAT | CellFlag.STATIC_BLOCKED)) === 0;
  const seen = new Uint8Array(N * N);
  const queue: number[] = [];
  const d = built.def.deployZone;
  for (let z = d.z0; z < d.z1; z++) {
    for (let x = d.x0; x < d.x1; x++) {
      const c = z * N + x;
      if (passable(c) && !occupied.has(c)) {
        seen[c] = 1;
        queue.push(c);
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head]!;
    if (coreCells.has(c)) return true;
    const x = c % N;
    const z = (c - x) / N;
    const next = [
      x > 0 ? c - 1 : -1,
      x < N - 1 ? c + 1 : -1,
      z > 0 ? c - N : -1,
      z < N - 1 ? c + N : -1,
    ];
    for (const n of next) {
      if (n < 0 || seen[n] || !passable(n)) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  return false;
}

export function validateMapDocument(raw: unknown): MapValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  let doc: MapDocument;
  try {
    doc = migrateMapDocument(raw);
  } catch (e) {
    return { errors: [(e as Error).message], warnings };
  }

  const bytes = mapDocumentBytes(doc);
  if (bytes > MAP_LIMITS.maxDocumentBytes)
    errors.push(`map is ${bytes} bytes, limit ${MAP_LIMITS.maxDocumentBytes}`);

  const title = doc.meta.title ?? '';
  if (title.length < MAP_LIMITS.minTitleLength || title.length > MAP_LIMITS.maxTitleLength) {
    errors.push(
      `title must be ${MAP_LIMITS.minTitleLength}–${MAP_LIMITS.maxTitleLength} characters`,
    );
  }
  if ((doc.meta.description ?? '').length > MAP_LIMITS.maxDescriptionLength) {
    errors.push(`description is longer than ${MAP_LIMITS.maxDescriptionLength} characters`);
  }

  const def = doc.def;
  if (def.size !== MAP_LIMITS.size) errors.push(`map size must be ${MAP_LIMITS.size} m`);
  const size = MAP_LIMITS.size;

  const points: [string, Vec2 | undefined][] = [
    ['castle centre', def.castleCenter],
    ['hill centre', def.hill?.center],
    ['core centre', def.core?.center],
    ['attacker spawn', def.attackerSpawn],
    ['defender spawn', def.defenderSpawn],
  ];
  for (const [name, p] of points) {
    if (!finitePoint(p, size)) errors.push(`${name} is outside the map`);
  }
  if (!validRect(def.outerWall?.rect, size)) errors.push('outer wall rectangle is invalid');
  if (!validRect(def.innerWall?.rect, size)) errors.push('inner wall rectangle is invalid');
  if (!validRect(def.deployZone, size)) errors.push('deploy zone rectangle is invalid');
  if (!def.tunnelExits?.length) errors.push('at least one tunnel exit is required');
  for (const p of def.tunnelExits ?? []) {
    if (!finitePoint(p, size)) errors.push('a tunnel exit is outside the map');
  }
  for (const id of ['R1', 'R2', 'R3'] as const) {
    const route = def.routes?.[id] ?? [];
    if (route.length === 0) continue;
    if (route.length < 2) errors.push(`route ${id} needs at least two waypoints`);
    if (route.some((p) => !finitePoint(p, size)))
      errors.push(`route ${id} has a point outside the map`);
  }
  if (errors.length > 0) return { errors, warnings };

  // Rules that need the built map.
  let built: BuiltMap;
  try {
    built = buildMapDocument(doc);
  } catch (e) {
    return { errors: [...errors, `map does not build: ${(e as Error).message}`], warnings };
  }

  const occupied = structureCells(built);
  for (const [name, p] of [
    ['attacker spawn', def.attackerSpawn],
    ['defender spawn', def.defenderSpawn],
  ] as const) {
    const c = Math.floor(p.z) * size + Math.floor(p.x);
    if (!walkable(built, occupied, c)) errors.push(`${name} stands on moat, rock or a structure`);
  }

  const inner = def.innerWall.rect;
  const t = def.innerWall.thickness;
  const keepInterior: Rect = {
    x0: inner.x0 + t,
    z0: inner.z0 + t,
    x1: inner.x1 - t,
    z1: inner.z1 - t,
  };
  if (!inRectHalfOpen(def.core.center, inner))
    errors.push('the core must stand inside the inner wall');
  for (const p of def.tunnelExits) {
    if (!inRectHalfOpen(p, keepInterior)) errors.push('every tunnel exit must be inside the keep');
  }

  for (const id of ['R1', 'R2', 'R3'] as const) {
    const route = def.routes[id];
    if (!route || route.length < 2) continue;
    const first = route[0]!;
    if (!inRectHalfOpen(first, def.deployZone)) {
      errors.push(`route ${id} must start inside the deploy zone`);
    }
  }
  if (!Object.values(def.routes).some((r) => r && r.length >= 2)) {
    warnings.push('no attacker route is defined');
  }

  if (errors.length === 0 && !coreReachable(built)) {
    errors.push('the core cannot be reached from the deploy zone over ground');
  }
  return { errors, warnings };
}
