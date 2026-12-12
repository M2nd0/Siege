import {
  STRUCTURE_STATS,
  TUNNEL,
  type BuiltMap,
  type EntityId,
  type Rng,
  type Side,
  type Vec2,
} from '@siege/shared';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { TICK_DT } from '../time';
import { openSpotNear } from '../units/guards';

/** The round's tunnel (TECH_PLAN §5.6). One per round, shared by every R3 wave. */
export interface TunnelState {
  path: readonly Vec2[];
  length: number;
  /** Dug distance along the path (m). */
  head: number;
  /** A wave has gone underground: the tunnel exists. */
  started: boolean;
  open: boolean;
  /** Revealed to DEF for the rest of the round. */
  detected: boolean;
}

function polylineLength(pts: readonly Vec2[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    l += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
  }
  return l;
}

/**
 * The round's tunnel: the public entrance route, then a random exit picked from
 * `def.tunnelExits` (DECISIONS 2026-12-12). The exit is never shown to DEF.
 */
export function newTunnel(map: BuiltMap, rng: Rng): TunnelState {
  const exits = map.def.tunnelExits;
  const exit = exits[rng.int(0, exits.length - 1)]!;
  const path = [...map.def.tunnelPath, exit];
  return {
    path,
    length: polylineLength(path),
    head: 0,
    started: false,
    open: false,
    detected: false,
  };
}

/** Point at distance `d` along the tunnel path. */
export function tunnelPoint(t: TunnelState, d: number): Vec2 {
  let rest = Math.max(0, d);
  for (let i = 1; i < t.path.length; i++) {
    const a = t.path[i - 1]!;
    const b = t.path[i]!;
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (rest <= l || i === t.path.length - 1) {
      const f = l > 0 ? Math.min(1, rest / l) : 0;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
    }
    rest -= l;
  }
  return { ...t.path[t.path.length - 1]! };
}

/** A unit at the tunnel entrance goes underground (not targetable, not visible to DEF). */
export function enterTunnel(world: World, u: UnitEntity): void {
  u.underground = { dist: 0 };
  u.move.mode = 'idle';
  u.move.path = null;
  u.move.link = null;
  u.combat.targetId = 0;
  u.combat.forced = false;
  u.combat.windupEndTick = -1;
  u.vel = { x: 0, z: 0 };
  u.wv.stage = 'tunnel';
  world.tunnel.started = true;
}

export function undergroundUnits(world: World): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.underground) out.push(e);
  }
  return out;
}

function detect(world: World, under: readonly UnitEntity[]): boolean {
  const t = world.tunnel;
  const points: Vec2[] = [tunnelPoint(t, t.head)];
  for (const u of under) points.push({ x: u.pos.x, z: u.pos.z });
  for (const e of world.entities.values()) {
    if (!e.alive || e.side !== 'DEF') continue;
    let r = 0;
    if (e.kind === 'Structure' && !e.rubble) r = STRUCTURE_STATS[e.type].listenRadius;
    else if (e.kind === 'Hero' && (e.heroClass === 'thief' || e.heroClass === 'mage')) {
      r = TUNNEL.heroDetectRadius;
    }
    if (r <= 0) continue;
    for (const p of points) if (Math.hypot(p.x - e.pos.x, p.z - e.pos.z) <= r) return true;
  }
  return false;
}

/**
 * Digging and underground travel (TECH_PLAN §5.6): the head advances `digSpeed` m/s per live
 * sapper at the head (max 2 count); units walk up to the head; once open they traverse at
 * speed ×0.8 and emerge at the cellar exit. Detection persists for the rest of the round.
 */
export function updateTunnel(world: World): void {
  const t = world.tunnel;
  if (!t.started) return;
  const under = undergroundUnits(world);
  if (!t.open) {
    let sappers = 0;
    for (const u of under)
      if (u.type === 'sapper' && u.underground!.dist >= t.head - 1e-6) sappers++;
    t.head += TUNNEL.digSpeed * Math.min(TUNNEL.maxSappers, sappers) * TICK_DT;
    if (t.head >= t.length) {
      t.head = t.length;
      t.open = true;
      world.events.push({ t: 'tunnel_open' });
    }
  }
  for (const u of under) {
    const ug = u.underground!;
    const speed = t.open ? u.speed * TUNNEL.openSpeedMult : u.speed;
    ug.dist = Math.min(ug.dist + speed * TICK_DT, t.head);
    if (t.open && ug.dist >= t.length) {
      const exit = t.path[t.path.length - 1]!;
      const p = openSpotNear(world, exit.x, exit.z, 'ATT');
      u.underground = null;
      u.layer = 0;
      u.pos = { x: p.x, y: 0, z: p.z };
      continue;
    }
    const p = tunnelPoint(t, ug.dist);
    u.pos = { x: p.x, y: TUNNEL.undergroundY, z: p.z };
  }
  if (!t.detected && detect(world, under)) {
    t.detected = true;
    world.events.push({ t: 'tunnel_detected' });
  }
}

/** Tunnel data a side may see: ATT always, DEF only once detected (TECH_PLAN §5.6, §5.10). */
export interface TunnelView {
  path: readonly Vec2[];
  head: Vec2;
  open: boolean;
  units: { id: EntityId; x: number; z: number }[];
}

export function tunnelViewFor(world: World, side: Side): TunnelView | null {
  const t = world.tunnel;
  if (!t.started) return null;
  if (side === 'DEF' && !t.detected) return null;
  return {
    path: t.path,
    head: tunnelPoint(t, t.head),
    open: t.open,
    units: undergroundUnits(world).map((u) => ({ id: u.id, x: u.pos.x, z: u.pos.z })),
  };
}

/** Seconds a fresh dig takes with `sappers` diggers. */
export const digSeconds = (t: TunnelState, sappers: number): number =>
  t.length / (TUNNEL.digSpeed * Math.min(TUNNEL.maxSappers, sappers));
