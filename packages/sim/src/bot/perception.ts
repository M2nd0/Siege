import { BLACKFOREST, ViewFlag, type PlayerView, type ViewEntity } from '@siege/shared';

/**
 * Read-only helpers over a `PlayerView` (TECH_PLAN §12.1: the bot sees only its fog-filtered
 * view) and the static map definition.
 */

export const MAP = BLACKFOREST;

const GUARD_TYPES: ReadonlySet<string> = new Set(['footman', 'crossbowman', 'priest']);
const SIEGE_TYPES: ReadonlySet<string> = new Set(['ram', 'catapult']);
const TOWER_TYPES: ReadonlySet<string> = new Set([
  'arrowTower',
  'ballista',
  'magicTower',
  'listeningPost',
]);
const WALL_TYPES: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_gate',
  'map_inner_wall',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
]);

export const isGuardType = (t: string): boolean => GUARD_TYPES.has(t);
export const isGuard = (e: ViewEntity): boolean => e.kind === 'Unit' && GUARD_TYPES.has(e.type);
export const isSiege = (e: ViewEntity): boolean => e.kind === 'Unit' && SIEGE_TYPES.has(e.type);
export const isTower = (e: ViewEntity): boolean =>
  e.kind === 'Structure' && TOWER_TYPES.has(e.type);
export const isWallLike = (e: ViewEntity): boolean =>
  e.kind === 'Structure' && WALL_TYPES.has(e.type);
export const isRubble = (e: ViewEntity): boolean => (e.flags & ViewFlag.RUBBLE) !== 0;
export const hasFlag = (e: ViewEntity, f: number): boolean => (e.flags & f) !== 0;

export const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
  Math.hypot(a.x - b.x, a.z - b.z);

/** Enemy units and heroes currently seen (not stale, not underground). */
export function enemyCombatants(view: PlayerView): ViewEntity[] {
  return view.entities.filter(
    (e) =>
      e.side !== view.side &&
      (e.kind === 'Unit' || e.kind === 'Hero') &&
      !hasFlag(e, ViewFlag.UNDERGROUND) &&
      !hasFlag(e, ViewFlag.LAST_KNOWN),
  );
}

export function ownUnits(view: PlayerView): ViewEntity[] {
  return view.entities.filter((e) => e.side === view.side && e.kind === 'Unit');
}

export function ownStructures(view: PlayerView): ViewEntity[] {
  return view.entities.filter((e) => e.side === view.side && e.kind === 'Structure');
}

export function enemyStructures(view: PlayerView): ViewEntity[] {
  return view.entities.filter((e) => e.side !== view.side && e.kind === 'Structure');
}

export function entityById(view: PlayerView, id: number): ViewEntity | undefined {
  return view.entities.find((e) => e.id === id);
}

/** Inside the outer wall ring (courtyard, keep, wall-walk). */
export function insideOuterWall(p: { x: number; z: number }): boolean {
  const r = MAP.outerWall.rect;
  return p.x >= r.x0 && p.x < r.x1 && p.z >= r.z0 && p.z < r.z1;
}

/** Inside the inner keep wall (core area). */
export function insideKeep(p: { x: number; z: number }): boolean {
  const r = MAP.innerWall.rect;
  return p.x >= r.x0 && p.x < r.x1 && p.z >= r.z0 && p.z < r.z1;
}

/** Beyond the moat on the attacker side of the outer wall. */
export function outsideMoat(p: { x: number; z: number }): boolean {
  const r = MAP.outerWall.rect;
  const m = MAP.moat.width + 1;
  return p.x < r.x0 - m || p.x >= r.x1 + m || p.z < r.z0 - m || p.z >= r.z1 + m;
}

/** Point with the most `points` within `radius`, among the points themselves. */
export function bestCluster<T extends { x: number; z: number }>(
  points: readonly T[],
  radius: number,
): { at: T; count: number } | null {
  let best: { at: T; count: number } | null = null;
  for (const p of points) {
    let n = 0;
    for (const q of points) if (dist(p, q) <= radius) n++;
    if (!best || n > best.count) best = { at: p, count: n };
  }
  return best;
}
