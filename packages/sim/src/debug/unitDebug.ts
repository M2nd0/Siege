import { MOVEMENT } from '@siege/shared';
import { TICK_DT } from '../time';
import type { UnitEntity } from '../world/entities';
import type { BlockedEntry } from '../nav/goalFields';
import type { World } from '../world/world';

/** Unit states shown by the debug overlay (UNIT_CONTROL v1.2 D1). */
export type UnitDebugState =
  'idle' | 'moving' | 'waitingPath' | 'engaging' | 'attacking' | 'blocked';

export interface UnitDebugInfo {
  id: number;
  side: 'ATT' | 'DEF';
  x: number;
  z: number;
  state: UnitDebugState;
  /** `move`, `fight`, `route`, `flow`, `path`, `hold`, `none`. */
  order: string;
  /** Combat target id, 0 = none. */
  target: number;
  speed: number;
  /** Field direction the unit follows (unit vector), when it is on a goal-field order. */
  dirX: number;
  dirZ: number;
  /** Goal slot, when it has one. */
  goalX: number;
  goalZ: number;
  hasGoal: boolean;
  approx: boolean;
}

export interface UnitDebugFrame {
  tick: number;
  navVersion: number;
  fieldsCached: number;
  fieldsBuilt: number;
  /** Cells expanded this tick / budget per tick (path budget usage). */
  budgetUsed: number;
  budget: number;
  repathLatencyTicks: number;
  maxPathWaitTicks: number;
  units: UnitDebugInfo[];
  blocked: BlockedEntry[];
}

/** What state a unit is in, derived from the real sim fields (never a guess). */
export function unitDebugState(world: World, u: UnitEntity): UnitDebugState {
  const m = u.move;
  if (m.mode === 'goal' && m.goal && m.goal.waitSince >= 0) return 'waitingPath';
  const speed = Math.hypot(u.vel.x, u.vel.z);
  if (
    u.combat.windupEndTick >= 0 ||
    (u.combat.targetId !== 0 && speed < 0.05 && m.mode !== 'goal')
  ) {
    return 'attacking';
  }
  if (u.combat.targetId !== 0 && speed >= 0.05) return 'engaging';
  if (m.mode === 'idle' || m.mode === 'hold' || m.mode === 'arrived') {
    return world.tick - m.lastBlockedTick <= Math.round(3 / TICK_DT) ? 'blocked' : 'idle';
  }
  return speed >= 0.05 ? 'moving' : 'waitingPath';
}

/** Snapshot of the real unit movement state for the client overlay (private matches only). */
export function buildUnitDebug(world: World): UnitDebugFrame {
  const units: UnitDebugInfo[] = [];
  for (const u of world.units) {
    if (!u.alive) continue;
    const m = u.move;
    const speed = Math.hypot(u.vel.x, u.vel.z);
    const g = m.goal;
    units.push({
      id: u.id,
      side: u.side,
      x: u.pos.x,
      z: u.pos.z,
      state: unitDebugState(world, u),
      order:
        m.mode === 'goal' ? (m.engage ? 'fight' : 'move') : m.mode === 'idle' ? 'none' : m.mode,
      target: u.combat.targetId,
      speed,
      dirX: speed > 0.05 ? u.vel.x / speed : 0,
      dirZ: speed > 0.05 ? u.vel.z / speed : 0,
      goalX: g ? g.sx : 0,
      goalZ: g ? g.sz : 0,
      hasGoal: g !== null,
      approx: m.approx,
    });
  }
  const gf = world.goalFields;
  return {
    tick: world.tick,
    navVersion: world.nav.version,
    fieldsCached: gf.size,
    fieldsBuilt: gf.stats.fieldsBuilt,
    budgetUsed: gf.lastBudgetUsed,
    budget: MOVEMENT.pathBudgetCells,
    repathLatencyTicks: gf.stats.repathLatencyTicks,
    maxPathWaitTicks: gf.stats.maxPathWaitTicks,
    units,
    blocked: world.blockedLog.slice(),
  };
}

/** Run-length encoded blocked-cell mask of layer 0 (`[start, length]` pairs) for the overlay. */
export function blockedCellsRle(world: World): number[] {
  const nav = world.nav;
  const out: number[] = [];
  let start = -1;
  for (let i = 0; i <= nav.n; i++) {
    const blocked = i < nav.n && !nav.isOpen(i, 'ATT') && !nav.isOpen(i, 'DEF');
    if (blocked && start < 0) start = i;
    else if (!blocked && start >= 0) {
      out.push(start, i - start);
      start = -1;
    }
  }
  return out;
}
