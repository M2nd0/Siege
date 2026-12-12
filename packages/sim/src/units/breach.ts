import { COMBAT, UNIT_ROLE, type Side } from '@siege/shared';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { isStructureTargetable } from '../structures/structures';
import { canEverAttack } from '../combat/targeting';

/**
 * Fight through enemy walls and gates (U4 extra 1). When a Fight order's direct route is cut
 * by an enemy wall or gate, the units that should break through attack it instead of ending
 * `blocked`: siege units when the way around is much longer than the direct route
 * (`COMBAT.breachDetourFactor`), every unit that can hit structures when there is no way
 * around at all. Both routes are 8-neighbour searches on the ground layer with small integer
 * step costs (deterministic: bucket queue, neighbours in a fixed order).
 */

export interface BreachPlan {
  structure: StructureEntity;
  /** Open cell centre in front of the structure (where the breachers gather). */
  stand: { x: number; z: number };
  /** No route around at all (everyone breaches) vs only a long detour (siege units). */
  noDetour: boolean;
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

/** Step costs: open ground, an enemy gate cell, an enemy wall (or other structure) cell. */
const COST_OPEN = 2;
const COST_GATE = 3;
const COST_WALL = 10;

/**
 * Shortest route from `start` to `goal` (8 neighbours, integer step costs, bucket queue).
 * `throughEnemy` lets it cross enemy destructible structures at a cost (gates cheaper than
 * walls, so a breach prefers the gate).
 */
function search(
  world: World,
  side: Side,
  start: number,
  goal: number,
  throughEnemy: boolean,
): { parent: Int32Array; dist: Int32Array; reached: boolean } {
  const nav = world.nav;
  const N = nav.size;
  const n = N * N;
  const parent = new Int32Array(n).fill(-1);
  const dist = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const buckets: number[][] = [];
  const cost = (c: number): number => {
    if (nav.walkable[c] !== 1) return 0;
    const b = nav.blockerFor(c, side);
    if (!b) return COST_OPEN;
    if (!throughEnemy || b.side === side || !b.destructible || !isStructureTargetable(b)) return 0;
    return b.gate ? COST_GATE : COST_WALL;
  };
  dist[start] = 0;
  buckets[0] = [start];
  for (let d = 0; d < buckets.length; d++) {
    const bucket = buckets[d];
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const c = bucket[i]!;
      if (done[c] || dist[c] !== d) continue;
      done[c] = 1;
      if (c === goal) return { parent, dist, reached: true };
      const cx = c % N;
      const cz = (c - cx) / N;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k]!;
        const nz = cz + DZ[k]!;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const v = nz * N + nx;
        if (done[v]) continue;
        const w = cost(v);
        if (w === 0) continue;
        // No corner cutting past blocked cells.
        if (k >= 4 && (cost(cz * N + nx) === 0 || cost(nz * N + cx) === 0)) continue;
        const nd = d + w + (k >= 4 ? 1 : 0);
        if (dist[v]! >= 0 && dist[v]! <= nd) continue;
        dist[v] = nd;
        parent[v] = c;
        (buckets[nd] ??= []).push(v);
      }
    }
    buckets[d] = [];
  }
  return { parent, dist, reached: false };
}

/** Finds the enemy structure that cuts the direct ground route from (fx, fz) to (tx, tz). */
export function findBreach(
  world: World,
  side: Side,
  fx: number,
  fz: number,
  tx: number,
  tz: number,
): BreachPlan | null {
  const nav = world.nav;
  const N = nav.size;
  const cell = (x: number, z: number): number =>
    Math.min(N - 1, Math.max(0, Math.floor(z))) * N + Math.min(N - 1, Math.max(0, Math.floor(x)));
  const start = cell(fx, fz);
  const goal = cell(tx, tz);
  if (nav.walkable[goal] !== 1 || !nav.isOpen(start, side)) return null;
  const direct = search(world, side, start, goal, true);
  if (!direct.reached) return null;
  // Walk back from the goal; remember the first enemy structure seen from the start side.
  let c = goal;
  let structure: StructureEntity | null = null;
  let stand = -1;
  while (c !== start && c >= 0) {
    const p = direct.parent[c]!;
    const b = nav.blockerFor(c, side);
    if (b && b.side !== side && p >= 0 && !nav.blockerFor(p, side)) {
      structure = b;
      stand = p;
    }
    c = p;
  }
  if (!structure || stand < 0) return null;
  const around = search(world, side, start, goal, false);
  const directLen = direct.dist[goal]!;
  const noDetour = !around.reached;
  if (!noDetour && around.dist[goal]! <= directLen * COMBAT.breachDetourFactor) return null;
  return {
    structure,
    stand: { x: (stand % N) + 0.5, z: Math.floor(stand / N) + 0.5 },
    noDetour,
  };
}

/** Units of a Fight group that should breach (siege first; everyone only with no detour). */
export function breachers(units: readonly UnitEntity[], plan: BreachPlan): UnitEntity[] {
  return units.filter(
    (u) =>
      u.layer === 0 &&
      canEverAttack(u, plan.structure) &&
      (plan.noDetour || UNIT_ROLE[u.type] === 'siege'),
  );
}
