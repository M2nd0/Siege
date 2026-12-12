import { ECONOMY, WORKERS, reject, type CommandResult, type EntityId } from '@siege/shared';
import { spend } from '../economy/economy';
import { TerrainFlag } from '../nav/grid';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';
import { createStructure, distToRect, updateStage } from './structures';

const EPS = 1e-9;
const REPAIR_PHASES = ['PREP', 'BATTLE', 'OVERTIME'];

function ownStructure(world: World, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  return s && s.kind === 'Structure' && s.alive && s.side === 'DEF' ? s : null;
}

const GATES: readonly string[] = ['map_gate', 'map_inner_gate', 'gate'];
const WALLS: readonly string[] = [
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'woodWall',
  'stoneWall',
];

/** Repair cost per HP (v1.1 §6: gates ×3, walls ×1.5; core has its own price). */
export function repairCostPerHp(s: StructureEntity): number {
  if (s.type === 'core') return ECONOMY.coreRepairCostPerHp;
  const mult = GATES.includes(s.type)
    ? ECONOMY.gateRepairCostMult
    : WALLS.includes(s.type)
      ? ECONOMY.wallRepairCostMult
      : 1;
  return ECONOMY.repairCostPerHp * mult;
}

/** HP a repair may reach: gates and walls only 60 % of maxHp in BATTLE/OVERTIME (v1.1 §6). */
export function repairCap(world: World, s: StructureEntity): number {
  const live = world.phase === 'BATTLE' || world.phase === 'OVERTIME';
  if (live && (GATES.includes(s.type) || WALLS.includes(s.type))) {
    return s.maxHp * ECONOMY.battleRepairCapFrac;
  }
  return s.maxHp;
}

/** Repair is blocked while the structure took enemy damage in the last `repairPauseOnHit` s. */
const recentlyHit = (world: World, s: StructureEntity): boolean =>
  world.tick - s.lastHitTick < secondsToTicks(ECONOMY.repairPauseOnHit);

/**
 * Starts a repair on a defender structure (DECISIONS 2026-12-12: there is no player command any
 * more; a masons' worker calls this when it stands in reach, see `units/workers.ts`). The
 * structure is repaired at `WORKERS.repairFracPerSec` of maxHp per second (core: 60 HP/s) for gold
 * per HP, up to `repairCap`. Barricades cannot be repaired. While the structure took damage in the
 * last 10 s the repair waits.
 */
export function startRepair(world: World, id: EntityId): CommandResult {
  if (!REPAIR_PHASES.includes(world.phase)) return reject('phase');
  const s = ownStructure(world, id);
  if (!s || s.rubble || !s.destructible) return reject('not_found');
  if (s.type === 'barricade') return reject('not_repairable');
  if (s.hp >= s.maxHp) return reject('full');
  if (s.hp >= repairCap(world, s) - EPS) return reject('cap');
  if (world.economy.DEF.gold <= 0) return reject('gold');
  s.repair ??= { pausedUntil: 0, debt: 0, worker: 0 };
  return { ok: true, id };
}

export function cancelRepair(world: World, id: EntityId): CommandResult {
  const s = ownStructure(world, id);
  if (!s || !s.repair) return reject('not_repairing');
  s.repair = null;
  return { ok: true, id };
}

const isGateType = (s: StructureEntity): boolean =>
  s.type === 'map_gate' || s.type === 'map_inner_gate';

/** An ATT unit within `rebuildBlockRadius` (scans entities: also valid between ticks). */
function attackerNear(world: World, s: StructureEntity): boolean {
  const r = ECONOMY.rebuildBlockRadius;
  for (const u of world.entities.values()) {
    if (u.kind !== 'Unit' || !u.alive || u.side !== 'ATT' || u.underground) continue;
    if (distToRect(u.pos.x, u.pos.z, s.rect) <= r) return true;
  }
  return false;
}

/**
 * `rebuild{id}`: a destroyed map wall segment (TECH_PLAN §5.5, v1.1 §6: 250 g, 12 s). Destroyed
 * main / inner gates are never rebuilt during the round: `rebuild` on their rubble places a
 * barricade in the gap instead.
 */
export function startRebuild(world: World, id: EntityId): CommandResult {
  if (world.phase !== 'PREP' && world.phase !== 'BATTLE') return reject('phase');
  const s = ownStructure(world, id);
  if (!s || !s.rubble || s.mapKey === null || s.type === 'core') return reject('not_found');
  if (isGateType(s)) return placeBarricade(world, s);
  if (s.rebuild) return reject('rebuilding');
  if (attackerNear(world, s)) return reject('enemy_near');
  const cfg = ECONOMY.rebuildWall;
  if (!spend(world, 'DEF', cfg.cost)) return reject('gold');
  s.rebuild = { readyTick: world.tick + secondsToTicks(cfg.seconds) };
  return { ok: true, id };
}

/**
 * Barricade in a destroyed gate's gap (v1.1 §6): 1200 HP, 200 g, built over 8 s like a
 * construction site (25 % → 100 % HP), one per gap and round, not repairable.
 */
function placeBarricade(world: World, gate: StructureEntity): CommandResult {
  if (gate.attachedTo !== 0) return reject('barricade_used');
  if (attackerNear(world, gate)) return reject('enemy_near');
  if (unitsOnFootprint(world, gate)) return reject('units');
  const cfg = ECONOMY.barricade;
  if (!spend(world, 'DEF', cfg.cost)) return reject('gold');
  const b = createStructure(world, 'barricade', 'DEF', gate.cells, gate.rect, { rot: gate.rot });
  b.invested = cfg.cost;
  const ticks = Math.max(1, secondsToTicks(cfg.seconds));
  b.hp = b.maxHp * ECONOMY.constructionStartHpFrac;
  b.construction = {
    endTick: world.tick + ticks,
    totalTicks: ticks,
    hpPerTick: (b.maxHp * (1 - ECONOMY.constructionStartHpFrac)) / ticks,
  };
  gate.attachedTo = b.id;
  world.nav.markDirty();
  return { ok: true, id: b.id };
}

function unitsOnFootprint(world: World, s: StructureEntity): boolean {
  let any = false;
  world.grid.query(s.pos.x, s.pos.z, 6, (_i, u) => {
    if (!any && u.alive && u.layer === 0 && distToRect(u.pos.x, u.pos.z, s.rect) < u.radius) {
      any = true;
    }
  });
  return any;
}

function finishRebuild(world: World, s: StructureEntity): void {
  const nav = world.nav;
  s.rebuild = null;
  s.rubble = false;
  s.hp = s.maxHp;
  updateStage(world, s);
  for (const c of s.cells) nav.terrain[c]! &= ~TerrainFlag.RUBBLE;
  if (s.wallWalk) {
    for (const c of s.cells) if (world.map.wallWalkOwner[c]! >= 0) nav.walkable[nav.n + c] = 1;
  }
  nav.setStructureCells(s.layer, s.cells, s.id);
  nav.terrainChanged();
  world.events.push({ t: 'rebuilt', id: s.id });
}

/** Runs active repairs (started by workers) and finishes rebuilds (each tick). */
export function updateRepairs(world: World): void {
  const now = world.tick;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.alive) continue;
    if (s.rebuild && now >= s.rebuild.readyTick) {
      if (!attackerNear(world, s) && !unitsOnFootprint(world, s)) finishRebuild(world, s);
      continue;
    }
    const r = s.repair;
    if (!r) continue;
    const cap = repairCap(world, s);
    if (s.rubble || s.hp >= cap - EPS) {
      s.repair = null;
      continue;
    }
    if (now < r.pausedUntil || (s.type !== 'core' && recentlyHit(world, s))) continue;
    const core = s.type === 'core';
    const rate = core ? ECONOMY.coreRepairHpPerSec : WORKERS.repairFracPerSec * s.maxHp;
    const costPerHp = repairCostPerHp(s);
    const amount = Math.min(rate * TICK_DT, cap - s.hp);
    const debt = r.debt + amount * costPerHp;
    const due = Math.floor(debt + EPS);
    if (due > 0 && !spend(world, 'DEF', due)) {
      s.repair = null; // gold ran out
      continue;
    }
    r.debt = Math.max(0, debt - due);
    s.hp += amount;
    updateStage(world, s);
    if (s.hp >= cap - EPS) {
      s.hp = cap;
      s.repair = null;
    }
  }
}
