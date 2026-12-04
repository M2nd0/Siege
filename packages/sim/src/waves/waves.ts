import { canBuyUnit } from '../economy/tech';
import {
  ATT_UNIT_TYPES,
  CellFlag,
  GLOBAL,
  LADDER,
  ROUTE_IDS,
  SIEGE_TOWER,
  TUNNEL,
  UNIT_STATS,
  WAVES,
  reject,
  type AttUnitType,
  type CommandResult,
  type EntityId,
  type PlayerIdx,
  type RouteId,
  type Vec2,
  type WaveTarget,
  type WaveTemplate,
  inRect,
} from '@siege/shared';
import { canAfford } from '../economy/economy';
import { buyInstant, purchase } from '../economy/queue';
import { isStructureTargetable } from '../structures/structures';
import { isKnownToAtt } from '../fog/reveal';
import { enterTunnel } from '../tunnel/tunnel';
import { updateRamAssault } from '../units/ram';
import {
  followCoreFlow,
  orderHold,
  orderMove,
  sendAlongRoute,
  sendAlongRouteFromHere,
} from '../units/orders';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import {
  createLadder,
  dockSpot,
  dockTower,
  isOuterSegment,
  ladderSpot,
  nearestClimbLink,
  nearestStairGround,
  pickSegment,
} from './climb';
import { updateBanner } from './banner';

export type { WaveTarget, WaveTemplate };

export interface Wave {
  id: number;
  unitIds: EntityId[];
  route: RouteId;
  target: WaveTarget;
  /** Units hold until this tick (redirect / cancel delay). */
  pausedUntil: number;
  pending: { kind: 'redirect'; route: RouteId; target: WaveTarget } | { kind: 'cancel' } | null;
  /** A unit reached layer 1 or the inside of the outer wall (no repel bounty). */
  breached: boolean;
  /** A unit left the wave by a direct commander order (no repel bounty, TECH_PLAN §5.7). */
  unitsLeft: boolean;
  /** Banner currently shown to DEF / ever shown (`wave_incoming` fires once). */
  banner: boolean;
  bannerShown: boolean;
  /** Structure the wave currently attacks (`nearest_structure` / explicit target). */
  focusId: EntityId | 0;
  done: boolean;
}

/**
 * A group of ATT units given one commander order (human players, DECISIONS "No human waves").
 * Only used for the DEF incoming banner; the units follow their normal orders.
 */
export interface OrderGroup {
  id: number;
  unitIds: EntityId[];
  /** Route nearest to the group when ordered (banner arrow direction only). */
  route: RouteId;
  banner: boolean;
  bannerShown: boolean;
  done: boolean;
}

export interface WavesState {
  list: Wave[];
  groups: OrderGroup[];
  /** ATT units killed by DEF this round (kill bounty, ECONOMY.defKillBounty). */
  attKilled: number;
  nextId: number;
  lastSendTick: number;
  /** Saved per player per match (max 6 slots); persist between rounds. */
  templates: Record<PlayerIdx, (WaveTemplate | null)[]>;
}

export function newWaves(templates?: WavesState['templates']): WavesState {
  const empty = (): (WaveTemplate | null)[] =>
    Array.from({ length: WAVES.templateSlots }, () => null);
  return {
    list: [],
    groups: [],
    attKilled: 0,
    nextId: 1,
    lastSendTick: -1e9,
    templates: templates ?? { 0: empty(), 1: empty() },
  };
}

const BUYABLE: readonly string[] = ATT_UNIT_TYPES.filter((t) => t !== 'troll');
const ATT_PHASES = ['PREP', 'BATTLE', 'OVERTIME'];

/** Live ATT population: troll 5, siege machines 3, others 1 (TECH_PLAN §5.7). */
export function livePop(world: World): number {
  let n = 0;
  for (const e of world.entities.values())
    if (e.kind === 'Unit' && e.alive && e.side === 'ATT') n += e.pop;
  return n;
}

/**
 * `buyUnits{type, count, buildingId?}`: units spawn in the deploy zone (or at the given own
 * production building); without enough gold they are queued (v1.1 §3.3).
 */
export function buyUnits(
  world: World,
  type: string,
  count: number,
  buildingId: EntityId | 0 = 0,
): CommandResult {
  if (!ATT_PHASES.includes(world.phase)) return reject('phase');
  if (!BUYABLE.includes(type)) return reject('type');
  if (!Number.isInteger(count) || count < 1) return reject('count');
  const t = type as AttUnitType;
  if (!canBuyUnit(world, 'ATT', t)) return reject('locked');
  if (livePop(world) + UNIT_STATS[t].pop * count > GLOBAL.maxAttackerPop) {
    return reject('pop_limit');
  }
  return purchase(world, 'ATT', t, count, buildingId);
}

function validTarget(world: World, target: WaveTarget): boolean {
  if (target === 'core' || target === 'nearest_structure') return true;
  const s = world.entities.get(target.structureId);
  return !!s && s.kind === 'Structure' && s.side === 'DEF' && isStructureTargetable(s);
}

function validTemplate(tpl: WaveTemplate): boolean {
  if (!ROUTE_IDS.includes(tpl.route)) return false;
  let n = 0;
  for (const [type, c] of Object.entries(tpl.units)) {
    if (!BUYABLE.includes(type) || !Number.isInteger(c) || (c ?? 0) < 0) return false;
    n += c ?? 0;
  }
  return n >= 1 && n <= GLOBAL.maxWaveSize;
}

/** `saveTemplate{slot, template}` (any phase). */
export function saveTemplate(
  world: World,
  player: PlayerIdx,
  slot: number,
  tpl: WaveTemplate,
): CommandResult {
  if (!Number.isInteger(slot) || slot < 0 || slot >= WAVES.templateSlots) return reject('slot');
  if (!validTemplate(tpl)) return reject('template');
  const target = typeof tpl.target === 'object' ? { ...tpl.target } : tpl.target;
  world.waves.templates[player][slot] = { units: { ...tpl.units }, route: tpl.route, target };
  return { ok: true };
}

const isIdle = (u: UnitEntity): boolean =>
  u.alive && u.side === 'ATT' && u.waveId === 0 && !u.underground;

export interface SendWaveArgs {
  unitIds?: readonly EntityId[];
  templateSlot?: number;
  player?: PlayerIdx;
  route?: RouteId;
  target?: WaveTarget;
}

/**
 * `sendWave{templateSlot | unitIds[], route, target}` (TECH_PLAN §5.7). A template takes
 * matching idle units and buys the missing ones. Max 24 units, 8 s global cooldown, R3 needs a
 * sapper.
 */
export function sendWave(world: World, args: SendWaveArgs): CommandResult {
  if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return reject('phase');
  const ws = world.waves;
  if (world.tick - ws.lastSendTick < secondsToTicks(GLOBAL.waveSendCooldown))
    return reject('cooldown');
  let route = args.route;
  let target = args.target;
  const units: UnitEntity[] = [];
  const toBuy: AttUnitType[] = [];
  if (args.templateSlot !== undefined) {
    const tpl = ws.templates[args.player ?? 0][args.templateSlot];
    if (!tpl) return reject('template');
    route ??= tpl.route;
    target ??= tpl.target;
    const idle: UnitEntity[] = [];
    for (const e of world.entities.values()) if (e.kind === 'Unit' && isIdle(e)) idle.push(e);
    for (const [type, count] of Object.entries(tpl.units)) {
      const have = idle.filter((u) => u.type === type).slice(0, count ?? 0);
      units.push(...have);
      for (let i = have.length; i < (count ?? 0); i++) toBuy.push(type as AttUnitType);
    }
  } else {
    const seen = new Set<number>();
    for (const id of args.unitIds ?? []) {
      const u = world.entities.get(id);
      if (!u || u.kind !== 'Unit' || !isIdle(u) || seen.has(id)) return reject('units');
      seen.add(id);
      units.push(u);
    }
  }
  target ??= 'core';
  const size = units.length + toBuy.length;
  if (size === 0) return reject('empty');
  if (size > GLOBAL.maxWaveSize) return reject('wave_too_large');
  if (!route || !ROUTE_IDS.includes(route)) return reject('route');
  if (!validTarget(world, target)) return reject('target');
  if (route === 'R3' && ![...units.map((u) => u.type), ...toBuy].includes('sapper')) {
    return reject('tunnel_needs_sapper');
  }
  if (toBuy.length > 0) {
    const cost = toBuy.reduce((g, t) => g + UNIT_STATS[t].cost, 0);
    const pop = toBuy.reduce((p, t) => p + UNIT_STATS[t].pop, 0);
    if (!canAfford(world, 'ATT', cost)) return reject('gold');
    if (livePop(world) + pop > GLOBAL.maxAttackerPop) return reject('pop_limit');
    for (const t of toBuy) {
      const id = buyInstant(world, 'ATT', t);
      if (id) units.push(world.entities.get(id) as UnitEntity);
    }
  }
  const wave: Wave = {
    id: ws.nextId++,
    unitIds: units.map((u) => u.id),
    route,
    target,
    pausedUntil: -1,
    pending: null,
    breached: false,
    unitsLeft: false,
    banner: false,
    bannerShown: false,
    focusId: 0,
    done: false,
  };
  ws.list.push(wave);
  ws.lastSendTick = world.tick;
  for (const u of units) {
    u.waveId = wave.id;
    u.wv = { stage: 'route', until: -1, segmentId: 0, spot: -1, linkId: -1 };
    u.combat.forced = false;
    u.combat.targetId = 0;
    // Units staged in the deploy zone start at the route's first point; units sent from
    // elsewhere (moved by an order) join the route at its nearest segment (DECISIONS P5).
    if (inRect(world.map.def.deployZone, u.pos.x, u.pos.z)) sendAlongRoute(world, u, route);
    else sendAlongRouteFromHere(world, u, route);
  }
  world.events.push({ t: 'wave_sent', waveId: wave.id, route, size: units.length });
  return { ok: true, id: wave.id as EntityId, ids: wave.unitIds.slice() };
}

/**
 * A unit leaves its wave by a direct commander order (TECH_PLAN §5.9 `order`). The wave is
 * marked so that, once empty, it is dissolved instead of counting as repelled.
 */
export function detachFromWave(world: World, u: UnitEntity): void {
  if (u.waveId === 0) return;
  const wave = getWave(world, u.waveId);
  if (wave) {
    wave.unitsLeft = true;
    wave.unitIds = wave.unitIds.filter((id) => id !== u.id);
  }
  u.waveId = 0;
  u.wv.stage = 'route';
  u.wv.segmentId = 0;
}

export function getWave(world: World, waveId: number): Wave | null {
  return world.waves.list.find((w) => w.id === waveId && !w.done) ?? null;
}

export function waveUnits(world: World, wave: Wave): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (const id of wave.unitIds) {
    const u = world.entities.get(id);
    if (u && u.kind === 'Unit' && u.alive && u.waveId === wave.id) out.push(u);
  }
  return out;
}

function pauseWave(world: World, wave: Wave, pending: NonNullable<Wave['pending']>): void {
  wave.pausedUntil = world.tick + secondsToTicks(GLOBAL.redirectDelay);
  wave.pending = pending;
  for (const u of waveUnits(world, wave)) {
    orderHold(u);
    u.wv.stage = 'paused';
    u.wv.segmentId = 0;
  }
}

function checkChange(world: World, waveId: number): Wave | CommandResult {
  if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return reject('phase');
  const wave = getWave(world, waveId);
  if (!wave) return reject('not_found');
  if (waveUnits(world, wave).some((u) => u.underground)) return reject('underground');
  return wave;
}

/** `redirectWave{waveId, route, target}`: stops for 3 s, then follows the new orders. */
export function redirectWave(
  world: World,
  waveId: number,
  route: RouteId,
  target: WaveTarget = 'core',
): CommandResult {
  const w = checkChange(world, waveId);
  if (!('unitIds' in w)) return w;
  if (!ROUTE_IDS.includes(route)) return reject('route');
  if (!validTarget(world, target)) return reject('target');
  if (route === 'R3' && !waveUnits(world, w).some((u) => u.type === 'sapper')) {
    return reject('tunnel_needs_sapper');
  }
  pauseWave(world, w, { kind: 'redirect', route, target });
  return { ok: true };
}

/** `cancelWave{waveId}`: stops for 3 s, then returns to the deploy zone as idle units. */
export function cancelWave(world: World, waveId: number): CommandResult {
  const w = checkChange(world, waveId);
  if (!('unitIds' in w)) return w;
  pauseWave(world, w, { kind: 'cancel' });
  return { ok: true };
}

function applyPending(world: World, wave: Wave, units: UnitEntity[]): void {
  const p = wave.pending!;
  wave.pending = null;
  if (p.kind === 'cancel') {
    wave.done = true;
    const at = world.map.def.attackerSpawn;
    for (const u of units) {
      u.waveId = 0;
      u.wv.stage = 'return';
      const jx = at.x + (world.rng.next() * 2 - 1) * WAVES.stagingSpread;
      const jz = at.z + (world.rng.next() * 2 - 1) * WAVES.stagingSpread;
      if (!orderMove(world, u, jx, jz)) orderHold(u);
    }
    return;
  }
  wave.route = p.route;
  wave.target = p.target;
  wave.focusId = 0;
  for (const u of units) {
    u.wv = { stage: 'route', until: -1, segmentId: 0, spot: -1, linkId: -1 };
    sendAlongRouteFromHere(world, u, p.route);
  }
}

// ---------------------------------------------------------------------------------------
// Per-unit stage machine
// ---------------------------------------------------------------------------------------

function targetPointOf(world: World, wave: Wave): Vec2 {
  if (typeof wave.target === 'object') {
    const s = world.entities.get(wave.target.structureId);
    if (s) return { x: s.pos.x, z: s.pos.z };
  }
  return world.map.def.core.center;
}

const preferredSegment = (world: World, wave: Wave): EntityId | 0 => {
  if (typeof wave.target !== 'object') return 0;
  const s = world.entities.get(wave.target.structureId);
  return s && s.kind === 'Structure' && isOuterSegment(s) ? s.id : 0;
};

/** The wave still has climbers on the way to a wall (bearers, siege towers). */
function hasClimbersComing(units: readonly UnitEntity[]): boolean {
  return units.some(
    (u) =>
      ((u.type === 'ladderBearer' || u.type === 'siegeTower') &&
        (u.wv.stage === 'route' || u.wv.stage === 'ladder' || u.wv.stage === 'placing')) ||
      u.wv.stage === 'dock',
  );
}

function startDescend(world: World, u: UnitEntity): void {
  const nav = world.nav;
  const g = nearestStairGround(world, u.pos.x, u.pos.z);
  if (orderMove(world, u, nav.centerX(g), nav.centerZ(g), 0, true)) u.wv.stage = 'descend';
  else toTarget(world, u);
}

function toTarget(world: World, u: UnitEntity): void {
  const wave = getWave(world, u.waveId);
  u.wv.stage = wave && wave.target !== 'core' ? 'target' : 'core';
  if (u.wv.stage === 'core') followCoreFlow(u);
  else u.move.mode = 'idle';
}

/** Nearest DEF structure ATT knows about (TECH_PLAN §5.7 `nearest_structure`). */
function nearestStructure(world: World, from: Vec2): StructureEntity | null {
  let best: StructureEntity | null = null;
  let bestD = Infinity;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.side !== 'DEF' || !isStructureTargetable(e) || e.trap) continue;
    if (!isKnownToAtt(world, e)) continue;
    const d = Math.hypot(e.pos.x - from.x, e.pos.z - from.z);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function focusOf(world: World, wave: Wave, leader: UnitEntity): StructureEntity | null {
  const cur = wave.focusId ? world.entities.get(wave.focusId) : undefined;
  if (cur && cur.kind === 'Structure' && isStructureTargetable(cur)) return cur;
  wave.focusId = 0;
  if (typeof wave.target === 'object') {
    const s = world.entities.get(wave.target.structureId);
    if (s && s.kind === 'Structure' && isStructureTargetable(s)) wave.focusId = s.id;
    else wave.target = 'core'; // destroyed: continue to the core
  } else if (wave.target === 'nearest_structure') {
    wave.focusId = nearestStructure(world, leader.pos)?.id ?? 0;
  }
  const f = wave.focusId ? world.entities.get(wave.focusId) : undefined;
  return f && f.kind === 'Structure' ? f : null;
}

function onRouteEnd(world: World, wave: Wave, u: UnitEntity, units: readonly UnitEntity[]): void {
  if (wave.route === 'R3') {
    enterTunnel(world, u);
    return;
  }
  const goal = targetPointOf(world, wave);
  const prefer = preferredSegment(world, wave);
  if (u.type === 'ladderBearer' && (wave.route === 'R2' || prefer)) {
    const seg = pickSegment(world, u, goal, prefer, false);
    const spot = seg ? ladderSpot(world, seg) : null;
    const nav = world.nav;
    if (seg && spot && orderMove(world, u, nav.centerX(spot.bottom), nav.centerZ(spot.bottom))) {
      u.wv.stage = 'ladder';
      u.wv.segmentId = seg.id;
      u.wv.spot = spot.bottom;
      return;
    }
  }
  if (u.type === 'siegeTower') {
    const seg = pickSegment(world, u, goal, prefer, true);
    const spot = seg ? dockSpot(world, seg, u.radius) : null;
    if (seg && spot && orderMove(world, u, spot.center.x, spot.center.z)) {
      u.wv.stage = 'dock';
      u.wv.segmentId = seg.id;
      return;
    }
  }
  if (u.type !== 'siegeTower' && (hasClimbersComing(units) || nearestClimbLink(world, u))) {
    u.wv.stage = 'wait';
    orderHold(u);
    return;
  }
  toTarget(world, u);
}

function segmentAlive(world: World, id: EntityId | 0): StructureEntity | null {
  const s = id ? world.entities.get(id) : undefined;
  return s && s.kind === 'Structure' && s.alive && !s.rubble ? s : null;
}

function stepUnit(world: World, wave: Wave, u: UnitEntity, units: readonly UnitEntity[]): void {
  const nav = world.nav;
  const w = u.wv;
  switch (w.stage) {
    case 'paused':
    case 'return':
      w.stage = 'route';
      break;
    case 'route':
      if (u.move.mode === 'arrived') onRouteEnd(world, wave, u, units);
      break;
    case 'ladder': {
      const seg = segmentAlive(world, w.segmentId);
      if (!seg) {
        w.segmentId = 0;
        toTarget(world, u);
        break;
      }
      const d = Math.hypot(nav.centerX(w.spot) - u.pos.x, nav.centerZ(w.spot) - u.pos.z);
      const tol = LADDER.standTolerance;
      if (d <= tol || (u.move.mode === 'idle' && d < 2 * tol)) {
        orderHold(u);
        w.stage = 'placing';
        w.until = world.tick + secondsToTicks(LADDER.placeSeconds);
      } else if (u.move.mode === 'idle') {
        orderMove(world, u, nav.centerX(w.spot), nav.centerZ(w.spot));
      }
      break;
    }
    case 'placing': {
      const seg = segmentAlive(world, w.segmentId);
      if (!seg) {
        w.segmentId = 0;
        toTarget(world, u);
      } else if (world.tick >= w.until) {
        createLadder(world, seg);
        w.segmentId = 0;
        w.stage = 'wait';
      }
      break;
    }
    case 'dock': {
      const seg = segmentAlive(world, w.segmentId);
      const spot = seg ? dockSpot(world, seg, u.radius) : null;
      if (!seg || !spot) {
        w.segmentId = 0;
        toTarget(world, u);
        break;
      }
      const d = Math.hypot(spot.center.x - u.pos.x, spot.center.z - u.pos.z);
      const tol = SIEGE_TOWER.dockTolerance;
      if (d <= tol || (u.move.mode === 'idle' && d < 3 * tol)) {
        if (dockTower(world, u, seg)) {
          orderHold(u);
          w.stage = 'docked';
        } else toTarget(world, u);
      } else if (u.move.mode === 'idle') {
        orderMove(world, u, spot.center.x, spot.center.z);
      }
      break;
    }
    case 'docked':
      break;
    case 'wait': {
      const link = nearestClimbLink(world, u);
      if (link) {
        if (orderMove(world, u, nav.centerX(link.to), nav.centerZ(link.to), 1, true)) {
          w.stage = 'climb';
          w.linkId = link.id;
        }
      } else if (!hasClimbersComing(units)) {
        toTarget(world, u);
      }
      break;
    }
    case 'climb':
      if (u.move.link) break;
      if (u.layer === 1) startDescend(world, u);
      else if (u.move.mode !== 'path') w.stage = 'wait';
      break;
    case 'descend':
      if (u.move.link) break;
      if (u.move.mode !== 'path') {
        if (u.layer === 0) toTarget(world, u);
        else startDescend(world, u);
      }
      break;
    case 'tunnel':
      if (!u.underground) {
        wave.breached = true;
        toTarget(world, u);
      }
      break;
    case 'target': {
      const f = focusOf(world, wave, units[0]!);
      if (!f) {
        w.stage = 'core';
        followCoreFlow(u);
        break;
      }
      if (u.combat.targetId !== f.id || !u.combat.forced) {
        u.combat.targetId = f.id;
        u.combat.forced = u.attack !== null;
        const c = f.cells[0];
        const goal = c !== undefined ? c : nav.nodeAt(f.layer, f.pos.x, f.pos.z) - f.layer * nav.n;
        if (
          !orderMove(
            world,
            u,
            (goal % nav.size) + 0.5,
            Math.floor(goal / nav.size) + 0.5,
            f.layer,
            true,
          )
        ) {
          followCoreFlow(u);
        }
        u.combat.targetId = f.id;
        u.combat.forced = u.attack !== null;
      }
      break;
    }
    case 'core':
      // Rams pick their own target: the nearest reachable gate (TECH_PLAN §5.6, DECISIONS P2).
      if (u.type === 'ram') updateRamAssault(world, u);
      break;
  }
}

function insideCastle(world: World, u: UnitEntity): boolean {
  if (u.layer === 1) return true;
  const N = world.map.size;
  const cx = Math.floor(u.pos.x);
  const cz = Math.floor(u.pos.z);
  if (cx < 0 || cz < 0 || cx >= N || cz >= N) return false;
  return (world.map.cellFlags[cz * N + cx]! & CellFlag.INSIDE_OUTER) !== 0;
}

/**
 * Wave controller (TECH_PLAN §5.6, §5.7), every tick: delays, per-unit stages (route end →
 * ladders / docking / climbing / tunnel / target), the banner rule and the repel bounty.
 */
export function updateWaves(world: World): void {
  const ws = world.waves;
  for (const wave of ws.list) {
    if (wave.done) continue;
    const units = waveUnits(world, wave);
    if (units.length === 0) {
      wave.done = true;
      wave.banner = false;
      if (wave.unitsLeft) {
        // Emptied (partly) by direct orders: dissolved, never repelled.
        world.events.push({ t: 'wave_dissolved', waveId: wave.id });
      } else if (!wave.breached) {
        // No repel bounty any more: DEF earns per kills instead (ECONOMY.defKillBounty).
        world.events.push({ t: 'wave_repelled', waveId: wave.id });
      }
      continue;
    }
    for (const u of units) if (!u.underground && insideCastle(world, u)) wave.breached = true;
    if (world.tick >= wave.pausedUntil && wave.pending) applyPending(world, wave, units);
    if (wave.done) continue;
    if (world.tick >= wave.pausedUntil) {
      for (const u of units) stepUnit(world, wave, u, units);
    }
    updateBanner(world, wave, units, false);
  }
  if (ws.list.some((w) => w.done)) ws.list = ws.list.filter((w) => !w.done);
  updateOrderGroups(world);
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.side === 'ATT' && e.waveId === 0) stepTask(world, e);
  }
}

// ---------------------------------------------------------------------------------------
// Human commander orders: order groups (banner) and order tasks (ladder, tunnel)
// ---------------------------------------------------------------------------------------

function nearestRoute(world: World, p: Vec2): RouteId {
  let best: RouteId = ROUTE_IDS[0]!;
  let bestD = Infinity;
  for (const r of ROUTE_IDS) {
    const pts = world.map.def.routes[r];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const l2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2 || 1;
      const f = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / l2),
      );
      const d = Math.hypot(a.x + (b.x - a.x) * f - p.x, a.z + (b.z - a.z) * f - p.z);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
  }
  return best;
}

/** The units given one commander order form a new order group (they leave older groups). */
export function formOrderGroup(world: World, units: readonly UnitEntity[]): void {
  const free = units.filter((u) => u.side === 'ATT' && u.waveId === 0);
  if (free.length === 0) return;
  const ids = new Set(free.map((u) => u.id));
  for (const g of world.waves.groups) g.unitIds = g.unitIds.filter((id) => !ids.has(id));
  world.waves.groups.push({
    id: world.waves.nextId++,
    unitIds: free.map((u) => u.id),
    route: nearestRoute(world, free[0]!.pos),
    banner: false,
    bannerShown: false,
    done: false,
  });
}

function updateOrderGroups(world: World): void {
  const ws = world.waves;
  for (const g of ws.groups) {
    const units: UnitEntity[] = [];
    for (const id of g.unitIds) {
      const u = world.entities.get(id);
      if (u && u.kind === 'Unit' && u.alive && u.waveId === 0) units.push(u);
    }
    if (units.length === 0) {
      g.done = true;
      g.banner = false;
      continue;
    }
    updateBanner(world, g, units, true);
  }
  if (ws.groups.some((g) => g.done)) ws.groups = ws.groups.filter((g) => !g.done);
}

/** Outer wall segment whose footprint is within `LADDER.orderSnapDist` of the point. */
function outerSegmentAt(world: World, p: Vec2): StructureEntity | null {
  let best: StructureEntity | null = null;
  let bestD: number = LADDER.orderSnapDist;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || !isOuterSegment(e) || !e.alive || e.rubble) continue;
    const r = e.rect;
    const dx = Math.max(r.x0 - p.x, 0, p.x - r.x1);
    const dz = Math.max(r.z0 - p.z, 0, p.z - r.z1);
    const d = Math.hypot(dx, dz);
    if (d <= bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/** Clears an order task (any new order on the unit). */
export function clearOrderTask(u: UnitEntity): void {
  if (u.waveId !== 0 || u.underground) return;
  u.wv = { stage: 'route', until: -1, segmentId: 0, spot: -1, linkId: -1 };
}

/**
 * Move order of a human commander on a free ATT unit (TECH_PLAN §5.7): a ladder bearer sent to
 * an outer wall segment builds a ladder there; a sapper (or any unit once the tunnel exists)
 * sent to the tunnel entrance goes underground and digs.
 */
export function assignOrderTask(world: World, u: UnitEntity, p: Vec2): void {
  clearOrderTask(u);
  if (u.waveId !== 0 || u.side !== 'ATT') return;
  const nav = world.nav;
  if (u.type === 'ladderBearer') {
    const seg = outerSegmentAt(world, p);
    const spot = seg ? ladderSpot(world, seg) : null;
    if (seg && spot && orderMove(world, u, nav.centerX(spot.bottom), nav.centerZ(spot.bottom))) {
      u.wv.stage = 'ladder';
      u.wv.segmentId = seg.id;
      u.wv.spot = spot.bottom;
    }
    return;
  }
  const entry = world.map.def.tunnelPath[0]!;
  if (Math.hypot(p.x - entry.x, p.z - entry.z) > TUNNEL.orderSnapDist) return;
  if (u.type !== 'sapper' && !world.tunnel.started) return;
  if (orderMove(world, u, entry.x, entry.z)) u.wv.stage = 'dig';
}

/** Per-tick order task of a free ATT unit (ladder building, tunnel entry). */
function stepTask(world: World, u: UnitEntity): void {
  const w = u.wv;
  const nav = world.nav;
  switch (w.stage) {
    case 'ladder': {
      const seg = segmentAlive(world, w.segmentId);
      if (!seg) return clearOrderTask(u);
      const d = Math.hypot(nav.centerX(w.spot) - u.pos.x, nav.centerZ(w.spot) - u.pos.z);
      const tol = LADDER.standTolerance;
      if (d <= tol || (u.move.mode === 'idle' && d < 2 * tol)) {
        orderHold(u);
        w.stage = 'placing';
        w.until = world.tick + secondsToTicks(LADDER.placeSeconds);
      } else if (u.move.mode === 'idle' || u.move.mode === 'arrived') {
        if (!orderMove(world, u, nav.centerX(w.spot), nav.centerZ(w.spot))) clearOrderTask(u);
      }
      return;
    }
    case 'placing': {
      const seg = segmentAlive(world, w.segmentId);
      if (!seg) return clearOrderTask(u);
      if (world.tick >= w.until) {
        createLadder(world, seg);
        clearOrderTask(u);
      }
      return;
    }
    case 'dig': {
      const entry = world.map.def.tunnelPath[0]!;
      const d = Math.hypot(entry.x - u.pos.x, entry.z - u.pos.z);
      if (d <= TUNNEL.entryRadius) enterTunnel(world, u);
      else if (u.move.mode !== 'path') clearOrderTask(u);
      return;
    }
    case 'tunnel':
      if (!u.underground) {
        clearOrderTask(u);
        orderHold(u);
      }
      return;
    default:
      return;
  }
}
