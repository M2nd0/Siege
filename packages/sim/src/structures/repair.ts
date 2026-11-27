import { ECONOMY, reject, type CommandResult, type EntityId } from '@siege/shared';
import { spend } from '../economy/economy';
import { TerrainFlag } from '../nav/grid';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';
import { distToRect, updateStage } from './structures';

const EPS = 1e-9;
const REPAIR_PHASES = ['PREP', 'BATTLE', 'OVERTIME'];

function ownStructure(world: World, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  return s && s.kind === 'Structure' && s.alive && s.side === 'DEF' ? s : null;
}

/** `repair{id}` (TECH_PLAN §5.5): 10 % maxHp/s (core: 60 HP/s) for gold per HP. */
export function startRepair(world: World, id: EntityId): CommandResult {
  if (!REPAIR_PHASES.includes(world.phase)) return reject('phase');
  const s = ownStructure(world, id);
  if (!s || s.rubble || !s.destructible) return reject('not_found');
  if (s.hp >= s.maxHp) return reject('full');
  if (world.economy.DEF.gold <= 0) return reject('gold');
  s.repair ??= { pausedUntil: 0, debt: 0 };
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

/** `rebuild{id}`: a destroyed map wall or gate segment (TECH_PLAN §5.5, §6.2). */
export function startRebuild(world: World, id: EntityId): CommandResult {
  if (world.phase !== 'PREP' && world.phase !== 'BATTLE') return reject('phase');
  const s = ownStructure(world, id);
  if (!s || !s.rubble || s.mapKey === null || s.type === 'core') return reject('not_found');
  if (s.rebuild) return reject('rebuilding');
  if (attackerNear(world, s)) return reject('enemy_near');
  const cfg = isGateType(s) ? ECONOMY.rebuildGate : ECONOMY.rebuildWall;
  if (!spend(world, 'DEF', cfg.cost)) return reject('gold');
  s.rebuild = { readyTick: world.tick + secondsToTicks(cfg.seconds) };
  return { ok: true, id };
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

/** Runs active repairs and finishes rebuilds (each tick). */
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
    if (s.rubble || s.hp >= s.maxHp) {
      s.repair = null;
      continue;
    }
    if (now < r.pausedUntil) continue;
    const core = s.type === 'core';
    const rate = core ? ECONOMY.coreRepairHpPerSec : ECONOMY.repairRateFrac * s.maxHp;
    const costPerHp = core ? ECONOMY.coreRepairCostPerHp : ECONOMY.repairCostPerHp;
    const amount = Math.min(rate * TICK_DT, s.maxHp - s.hp);
    const debt = r.debt + amount * costPerHp;
    const due = Math.floor(debt + EPS);
    if (due > 0 && !spend(world, 'DEF', due)) {
      s.repair = null; // gold ran out
      continue;
    }
    r.debt = Math.max(0, debt - due);
    s.hp += amount;
    updateStage(world, s);
    if (s.hp >= s.maxHp - EPS) {
      s.hp = s.maxHp;
      s.repair = null;
    }
  }
}
