import { COMBAT, UNIT_RULES } from '@siege/shared';
import { findPath } from '../nav/astar';
import { isStructureTargetable } from '../structures/structures';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { followCoreFlow } from './orders';

const OUTER_GATES: readonly string[] = ['map_gate', 'gate'];

/** Gate types a ram goes for: outer and built gates first, then the inner gate. */
function gateRank(s: StructureEntity): number {
  if (OUTER_GATES.includes(s.type)) return 0;
  if (s.type === 'map_inner_gate') return 1;
  return -1;
}

/** Gate cell nearest to the ram (the A* goal). */
function nearestCell(world: World, u: UnitEntity, s: StructureEntity): number {
  const nav = world.nav;
  let best = s.cells[0]!;
  let bestD = Infinity;
  for (const c of s.cells) {
    const d = Math.hypot(nav.centerX(c) - u.pos.x, nav.centerZ(c) - u.pos.z);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return s.layer * nav.n + best;
}

/**
 * Ram target choice: the nearest intact enemy gate it can reach without breaking anything else,
 * within `gateSearchRadius` of path (outer / built gates first, then the inner gate). Returns the gate and the A* path to it, or
 * null when no gate is reachable (the ram then breaks walls on FF_ATT_CORE).
 */
export function pickRamGate(
  world: World,
  u: UnitEntity,
): { gate: StructureEntity; path: number[] } | null {
  const nav = world.nav;
  const gates: StructureEntity[] = [];
  for (const e of world.entities.values()) {
    if (
      e.kind === 'Structure' &&
      e.side !== u.side &&
      isStructureTargetable(e) &&
      gateRank(e) >= 0
    ) {
      gates.push(e);
    }
  }
  const dist = (s: StructureEntity): number => Math.hypot(s.pos.x - u.pos.x, s.pos.z - u.pos.z);
  gates.sort((a, b) => gateRank(a) - gateRank(b) || dist(a) - dist(b) || a.id - b.id);
  const start = nav.nodeAt(u.layer, u.pos.x, u.pos.z);
  const radius = UNIT_RULES.ram.gateSearchRadius;
  // A path of length L expands at most ~ (2L)² cells; this keeps failed searches cheap.
  const maxExpansions = 4 * radius * radius;
  for (const g of gates) {
    if (dist(g) > radius + 4) continue;
    const path = findPath(nav, start, nearestCell(world, u, g), u.side, maxExpansions, true);
    if (path && pathLength(world, start, path) <= radius) return { gate: g, path };
  }
  return null;
}

function pathLength(world: World, start: number, path: readonly number[]): number {
  const nav = world.nav;
  let len = 0;
  let prev = start;
  for (const n of path) {
    len += Math.hypot(nav.centerX(n) - nav.centerX(prev), nav.centerZ(n) - nav.centerZ(prev));
    prev = n;
  }
  return len;
}

/**
 * Keeps a ram on its own target (called each tick for rams heading for the core): while its
 * gate stands it follows the path and rams it; when the gate falls it picks the next one;
 * with no reachable gate it follows FF_ATT_CORE and breaks the walls in its way.
 */
export function updateRamAssault(world: World, u: UnitEntity): void {
  const c = u.combat;
  const cur = c.forced && c.targetId ? world.entities.get(c.targetId) : undefined;
  if (cur && cur.kind === 'Structure' && isStructureTargetable(cur)) return;
  if ((world.tick + u.id) % COMBAT.retargetTicks !== 0 && u.move.mode === 'flow') return;
  const pick = pickRamGate(world, u);
  if (!pick) {
    c.forced = false;
    if (u.move.mode !== 'flow') followCoreFlow(u);
    return;
  }
  u.move.mode = 'path';
  u.move.path = pick.path;
  u.move.pathIdx = 0;
  u.move.route = null;
  u.move.engage = false;
  u.move.obstructionId = 0;
  c.targetId = pick.gate.id;
  c.forced = true;
}
