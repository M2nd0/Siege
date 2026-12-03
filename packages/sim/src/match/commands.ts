import {
  UNIT_TYPES,
  WHEEL,
  reject,
  type Command,
  type CommandResult,
  type EntityId,
  type PlayerIdx,
  type Side,
  type Vec2,
  type WaveTarget,
  type WheelOption,
} from '@siege/shared';
import { castAbility, loadoutOf, pickAbilities } from '../abilities/abilities';
import { hasStatus } from '../combat/status';
import { cancelQueued } from '../economy/queue';
import { isKnownToAtt } from '../fog/reveal';
import { viewTick } from '../fog/view';
import {
  moveStructure,
  placeStructure,
  sellStructure,
  upgradeStructure,
} from '../structures/build';
import { cancelRepair, startRebuild, startRepair } from '../structures/repair';
import { isStructureTargetable } from '../structures/structures';
import { buyGuards, callReinforcements } from '../units/guards';
import { orderGroupMove } from '../units/groupOrder';
import { orderAttackTarget, orderHold, orderMove, orderStop } from '../units/orders';
import {
  assignOrderTask,
  buyUnits,
  clearOrderTask,
  detachFromWave,
  formOrderGroup,
  cancelWave,
  getWave,
  redirectWave,
  saveTemplate,
  sendWave,
} from '../waves/waves';
import type { Entity, HeroEntity, HeroOrder, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isPoint = (p: unknown): p is Vec2 =>
  typeof p === 'object' && p !== null && isNum((p as Vec2).x) && isNum((p as Vec2).z);
const isIdList = (v: unknown): v is EntityId[] =>
  Array.isArray(v) && v.length <= 1000 && v.every(isInt);

function validWaveTarget(t: unknown): t is WaveTarget | undefined {
  if (t === undefined || t === 'core' || t === 'nearest_structure') return true;
  return typeof t === 'object' && t !== null && isInt((t as { structureId: unknown }).structureId);
}

/** The entity is visible to `side` (orders may only target what the player can see). */
function visibleTo(world: World, side: Side, e: Entity): boolean {
  if (!e.alive) return false;
  if (e.side === side) return true;
  if (e.kind === 'Structure') {
    if (side === 'ATT') return isKnownToAtt(world, e);
    return world.vis.isVisible(side, e.pos.x, e.pos.z);
  }
  if (e.kind === 'Unit' && e.underground) return false;
  if (
    (e.kind === 'Unit' || e.kind === 'Hero') &&
    hasStatus(e.statuses, 'invisible', viewTick(world))
  )
    return false;
  return world.vis.isVisible(side, e.pos.x, e.pos.z);
}

/** Commander order on own units (TECH_PLAN §5.9). Ordered wave units leave their wave. */
function applyOrder(
  world: World,
  side: Side,
  cmd: Extract<Command, { t: 'order' }>,
): CommandResult {
  if (!isIdList(cmd.unitIds) || cmd.unitIds.length === 0) return reject('units');
  const units: UnitEntity[] = [];
  const heroes: HeroEntity[] = [];
  const seen = new Set<number>();
  for (const id of cmd.unitIds) {
    const u = world.entities.get(id);
    if (u && u.kind === 'Hero' && u.alive && u.side === side) {
      if (!seen.has(id)) heroes.push(u);
      seen.add(id);
      continue;
    }
    if (!u || u.kind !== 'Unit' || !u.alive || u.side !== side || u.underground) {
      return reject('units');
    }
    if (!seen.has(id)) units.push(u);
    seen.add(id);
  }
  const heroResult = orderHeroes(world, side, heroes, cmd);
  if (units.length === 0) return heroResult;
  const N = world.map.size;
  let n = 0;
  if (cmd.kind === 'move' || cmd.kind === 'attackMove') {
    const p = cmd.point;
    if (!isPoint(p) || p.x < 0 || p.z < 0 || p.x >= N || p.z >= N) return reject('point');
    const layer = cmd.layer === 1 ? 1 : 0;
    let ordered: readonly UnitEntity[];
    if (layer === 0) {
      // One shared goal-cell flow field, a slot per unit, group speed (UNIT_CONTROL v1.2).
      ordered = orderGroupMove(world, units, p.x, p.z, {
        engage: cmd.kind === 'attackMove',
      }).ordered;
    } else {
      ordered = units.filter((u) =>
        orderMove(world, u, p.x, p.z, layer, cmd.kind === 'attackMove'),
      );
    }
    for (const u of ordered) {
      u.combat.forced = false;
      detachFromWave(world, u);
      if (side === 'ATT' && layer === 0) assignOrderTask(world, u, p);
      else clearOrderTask(u);
      n++;
    }
    if (side === 'ATT') formOrderGroup(world, units);
    return n > 0 ? { ok: true } : reject('no_path');
  }
  if (cmd.kind === 'attackTarget') {
    const t = isInt(cmd.targetId) ? world.entities.get(cmd.targetId) : undefined;
    if (!t || t.side === side || !visibleTo(world, side, t)) return reject('target');
    if (t.kind === 'Structure' && !isStructureTargetable(t)) return reject('target');
    for (const u of units) {
      if (orderAttackTarget(world, u, t.id)) {
        detachFromWave(world, u);
        clearOrderTask(u);
        n++;
      }
    }
    if (side === 'ATT') formOrderGroup(world, units);
    return n > 0 ? { ok: true } : reject('cannot_attack');
  }
  if (cmd.kind === 'hold' || cmd.kind === 'stop') {
    for (const u of units) {
      if (cmd.kind === 'hold') orderHold(u);
      else orderStop(u);
      detachFromWave(world, u);
      clearOrderTask(u);
    }
    return { ok: true };
  }
  return reject('kind');
}

/** Commander orders to the own hero (TECH_PLAN §7.3 FollowOrder). */
function orderHeroes(
  world: World,
  side: Side,
  heroes: readonly HeroEntity[],
  cmd: Extract<Command, { t: 'order' }>,
): CommandResult {
  if (heroes.length === 0) return reject('units');
  const N = world.map.size;
  let order: HeroOrder | null;
  if (cmd.kind === 'move' || cmd.kind === 'attackMove') {
    const p = cmd.point;
    if (!isPoint(p) || p.x < 0 || p.z < 0 || p.x >= N || p.z >= N) return reject('point');
    order = {
      kind: 'move',
      x: p.x,
      z: p.z,
      layer: cmd.layer === 1 ? 1 : 0,
      engage: cmd.kind === 'attackMove',
    };
  } else if (cmd.kind === 'attackTarget') {
    const t = isInt(cmd.targetId) ? world.entities.get(cmd.targetId) : undefined;
    if (!t || t.side === side || !visibleTo(world, side, t)) return reject('target');
    if (t.kind === 'Structure' && !isStructureTargetable(t)) return reject('target');
    if (t.kind !== 'Structure' && t.kind !== 'Unit' && t.kind !== 'Hero') return reject('target');
    order = { kind: 'attackTarget', targetId: t.id };
  } else if (cmd.kind === 'hold' || cmd.kind === 'stop') {
    order = null;
  } else {
    return reject('kind');
  }
  for (const h of heroes) {
    h.ai.order = order;
    h.ai.path = null;
    if (h.ai.mode !== 'retreat') h.ai.mode = order ? 'order' : 'hold';
    if (!order) h.ai.anchor = { x: h.pos.x, z: h.pos.z, layer: h.layer };
  }
  return { ok: true };
}

/**
 * Gameplay commands of the §5.9 table (meta commands — pick, ready, hero mode, surrender —
 * are handled by `Match`). The caller has already checked side and phase.
 */
export function applyWorldCommand(
  world: World,
  player: PlayerIdx,
  side: Side,
  cmd: Command,
): CommandResult {
  switch (cmd.t) {
    case 'pickAbilities':
      return pickAbilities(world, cmd.a, cmd.b);
    case 'buyUnits':
      if (cmd.buildingId !== undefined && !isInt(cmd.buildingId)) return reject('spawn');
      return buyUnits(world, cmd.unitType, cmd.count, cmd.buildingId ?? 0);
    case 'cancelQueued':
      if (!isInt(cmd.buildingId)) return reject('spawn');
      if (cmd.unitType !== undefined && !(UNIT_TYPES as readonly string[]).includes(cmd.unitType))
        return reject('type');
      return cancelQueued(world, side, cmd.buildingId, cmd.unitType);
    case 'saveTemplate':
      if (typeof cmd.template !== 'object' || cmd.template === null) return reject('template');
      if (!validWaveTarget(cmd.template.target)) return reject('template');
      return saveTemplate(world, player, cmd.slot, cmd.template);
    case 'sendWave':
      if (cmd.unitIds !== undefined && !isIdList(cmd.unitIds)) return reject('units');
      if (cmd.templateSlot !== undefined && !isInt(cmd.templateSlot)) return reject('template');
      if (!validWaveTarget(cmd.target)) return reject('target');
      return sendWave(world, {
        unitIds: cmd.unitIds,
        templateSlot: cmd.templateSlot,
        player,
        route: cmd.route,
        target: cmd.target,
      });
    case 'redirectWave':
      if (!validWaveTarget(cmd.target)) return reject('target');
      return redirectWave(world, cmd.waveId, cmd.route, cmd.target);
    case 'cancelWave':
      return cancelWave(world, cmd.waveId);
    case 'castAbility':
      if (!isPoint(cmd.point)) return reject('point');
      return castAbility(
        world,
        cmd.ability,
        cmd.point,
        isInt(cmd.structureId) ? cmd.structureId : 0,
      );
    case 'place':
      if (!isPoint(cmd.cell) || !isInt(cmd.cell.x) || !isInt(cmd.cell.z) || !isInt(cmd.rot)) {
        return reject('cell');
      }
      return placeStructure(world, cmd.structureType, cmd.cell.x, cmd.cell.z, cmd.rot, side);
    case 'sell':
      return sellStructure(world, cmd.id, side);
    case 'move':
      if (!isPoint(cmd.cell) || !isInt(cmd.cell.x) || !isInt(cmd.cell.z) || !isInt(cmd.rot)) {
        return reject('cell');
      }
      return moveStructure(world, cmd.id, cmd.cell.x, cmd.cell.z, cmd.rot, side);
    case 'upgrade':
      return upgradeStructure(world, cmd.id, cmd.upgrade);
    case 'buyGuard':
      return buyGuards(world, cmd.guardType, cmd.count, cmd.spawn);
    case 'repair':
      return startRepair(world, cmd.id);
    case 'cancelRepair':
      return cancelRepair(world, cmd.id);
    case 'rebuild':
      return startRebuild(world, cmd.id);
    case 'callReinforcements':
      return callReinforcements(world, cmd.gateId);
    case 'order':
      return applyOrder(world, side, cmd);
    case 'wheel':
      return applyWheel(world, player, side, cmd.option, cmd.point);
    default:
      return reject('unknown');
  }
}

// ---------------------------------------------------------------- wheels (TECH_PLAN §11.6)

function ownUnits(world: World, side: Side): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.side === side && !e.underground) out.push(e);
  }
  return out;
}

function mapStructureByType(world: World, type: string): StructureEntity | null {
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.type === type && e.mapKey !== null) return e;
  }
  return null;
}

function nearestVisible(
  world: World,
  side: Side,
  from: Vec2,
  pred: (e: Entity) => boolean,
): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const e of world.entities.values()) {
    if (e.side === side || !pred(e) || !visibleTo(world, side, e)) continue;
    const d = Math.hypot(e.pos.x - from.x, e.pos.z - from.z);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function centroid(units: readonly UnitEntity[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const u of units) {
    x += u.pos.x;
    z += u.pos.z;
  }
  return { x: x / units.length, z: z / units.length };
}

function orderAll(
  world: World,
  side: Side,
  units: UnitEntity[],
  kind: 'move' | 'attackMove' | 'attackTarget' | 'hold',
  point?: Vec2,
  targetId?: EntityId,
): CommandResult {
  if (units.length === 0) return reject('no_units');
  return applyOrder(world, side, {
    t: 'order',
    unitIds: units.map((u) => u.id),
    kind,
    point,
    targetId,
  });
}

/** Executes a hero-mode wheel option (TECH_PLAN §11.6). */
export function applyWheel(
  world: World,
  player: PlayerIdx,
  side: Side,
  option: WheelOption,
  point?: Vec2,
): CommandResult {
  const def = world.map.def;
  if (side === 'ATT') {
    const units = ownUnits(world, 'ATT');
    switch (option) {
      case 'attackMainGate': {
        const g = mapStructureByType(world, 'map_gate');
        if (!g || !isStructureTargetable(g)) return reject('target');
        return orderAll(
          world,
          side,
          units.filter((u) => u.attack),
          'attackTarget',
          undefined,
          g.id,
        );
      }
      case 'retreat': {
        // Waves in the tunnel cannot turn back (TECH_PLAN §5.7).
        const waveIds = new Set(units.map((u) => u.waveId).filter((w) => w !== 0));
        let ok = false;
        for (const w of waveIds) if (getWave(world, w) && cancelWave(world, w).ok) ok = true;
        const free = units.filter((u) => u.waveId === 0);
        if (free.length > 0 && orderAll(world, side, free, 'move', def.attackerSpawn).ok) ok = true;
        return ok ? { ok: true } : reject('no_units');
      }
      case 'attackNearestTower': {
        if (units.length === 0) return reject('no_units');
        const t = nearestVisible(
          world,
          side,
          centroid(units),
          (e) => e.kind === 'Structure' && e.turret !== null && isStructureTargetable(e),
        );
        if (!t) return reject('target');
        return orderAll(
          world,
          side,
          units.filter((u) => u.attack),
          'attackTarget',
          undefined,
          t.id,
        );
      }
      case 'holdPosition':
        return orderAll(world, side, units, 'hold');
      case 'sendTemplate1':
      case 'sendTemplate2':
      case 'sendTemplate3': {
        const slot = WHEEL.templateSlots[Number(option.slice(-1)) - 1]!;
        return sendWave(world, { templateSlot: slot, player });
      }
      case 'castAbility1':
      case 'castAbility2': {
        if (!isPoint(point)) return reject('point');
        const ability = loadoutOf(world)[option === 'castAbility1' ? 0 : 1];
        if (!ability) return reject('ability');
        let structureId: EntityId | 0 = 0;
        if (ability === 'freezeWall') {
          const s = nearestVisible(
            world,
            side,
            point,
            (e) => e.kind === 'Structure' && e.side === 'DEF',
          );
          structureId = s ? s.id : 0;
        }
        return castAbility(world, ability, point, structureId);
      }
      default:
        return reject('option');
    }
  }
  const guards = ownUnits(world, 'DEF');
  switch (option) {
    case 'guardsToCore':
      return orderAll(world, side, guards, 'move', def.defenderSpawn);
    case 'guardsToMainGate': {
      const g = mapStructureByType(world, 'map_gate');
      if (!g) return reject('target');
      // Stand just inside the gate (west of it).
      return orderAll(world, side, guards, 'move', { x: g.rect.x0 - 3, z: g.pos.z });
    }
    case 'guardsHold':
      return orderAll(world, side, guards, 'hold');
    case 'guardsAttackNearest': {
      if (guards.length === 0) return reject('no_units');
      const t = nearestVisible(
        world,
        side,
        centroid(guards),
        (e) => e.kind === 'Unit' || e.kind === 'Hero',
      );
      if (!t) return reject('target');
      return orderAll(world, side, guards, 'attackMove', { x: t.pos.x, z: t.pos.z });
    }
    case 'buyFootmen':
      return buyGuards(world, 'footman', WHEEL.footmen, 'core');
    case 'buyCrossbowmen':
      return buyGuards(world, 'crossbowman', WHEEL.crossbowmen, 'core');
    case 'repairWeakestWall': {
      let best: StructureEntity | null = null;
      for (const e of world.entities.values()) {
        if (e.kind !== 'Structure' || e.side !== 'DEF' || !e.alive || e.rubble || e.repair)
          continue;
        if (
          !['map_wall', 'map_wall_weak', 'map_inner_wall', 'woodWall', 'stoneWall'].includes(e.type)
        )
          continue;
        if (e.hp >= e.maxHp) continue;
        if (!best || e.hp / e.maxHp < best.hp / best.maxHp) best = e;
      }
      return best ? startRepair(world, best.id) : reject('nothing_to_repair');
    }
    case 'repairCore':
      return startRepair(world, world.coreId);
    case 'callReinforcements': {
      for (const e of world.entities.values()) {
        if (
          e.kind === 'Structure' &&
          e.type === 'reinforcementGate' &&
          e.alive &&
          world.tick >= e.readyTick
        ) {
          return callReinforcements(world, e.id);
        }
      }
      return reject('no_gate');
    }
    default:
      return reject('option');
  }
}
