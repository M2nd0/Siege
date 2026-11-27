import {
  DEF_GUARD_TYPES,
  GLOBAL,
  REINFORCEMENTS,
  UNIT_STATS,
  reject,
  type CommandResult,
  type DefGuardType,
  type EntityId,
  type Side,
} from '@siege/shared';
import { spend } from '../economy/economy';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { spawnUnit } from './spawn';

const GUARDS: readonly string[] = DEF_GUARD_TYPES;
const GUARD_PHASES = ['PREP', 'BATTLE', 'OVERTIME'];

export function liveGuards(world: World): number {
  let n = 0;
  for (const e of world.entities.values())
    if (e.kind === 'Unit' && e.alive && e.side === 'DEF') n++;
  return n;
}

/**
 * Nearest open ground cell to (x, z) for `side`, searched in growing square rings; returns the
 * cell centre. Deterministic.
 */
export function openSpotNear(
  world: World,
  x: number,
  z: number,
  side: Side,
): { x: number; z: number } {
  const nav = world.nav;
  const N = nav.size;
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  for (let r = 0; r < 24; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const gx = cx + dx;
        const gz = cz + dz;
        if (gx < 0 || gz < 0 || gx >= N || gz >= N) continue;
        const node = gz * N + gx;
        if (!nav.isOpen(node, side)) continue;
        const d = Math.hypot(gx + 0.5 - x, gz + 0.5 - z);
        if (d < bestD) {
          bestD = d;
          best = node;
        }
      }
    }
    if (best >= 0) return { x: nav.centerX(best), z: nav.centerZ(best) };
  }
  return { x, z };
}

/** Spawns `count` units around a point with a small seeded jitter. */
export function spawnGroup(
  world: World,
  type: UnitEntity['type'],
  side: Side,
  x: number,
  z: number,
  count: number,
  spread: number,
): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (let i = 0; i < count; i++) {
    const jx = x + (world.rng.next() * 2 - 1) * spread;
    const jz = z + (world.rng.next() * 2 - 1) * spread;
    const p = openSpotNear(world, jx, jz, side);
    out.push(spawnUnit(world, type, side, p.x, p.z));
  }
  return out;
}

function reinforcementGate(world: World, id: EntityId): StructureEntity | null {
  const s = world.entities.get(id);
  return s &&
    s.kind === 'Structure' &&
    s.alive &&
    s.side === 'DEF' &&
    s.type === 'reinforcementGate'
    ? s
    : null;
}

/** Spawn point in front of a reinforcement gate (just south of its footprint). */
function gateSpawnPoint(world: World, g: StructureEntity): { x: number; z: number } {
  return openSpotNear(world, g.pos.x, g.rect.z1 + 1, 'DEF');
}

/** `buyGuard{type, count, spawn}` (TECH_PLAN §5.9): at the core or a reinforcement gate. */
export function buyGuards(
  world: World,
  type: string,
  count: number,
  spawn: 'core' | EntityId = 'core',
): CommandResult {
  if (!GUARD_PHASES.includes(world.phase)) return reject('phase');
  if (!GUARDS.includes(type)) return reject('type');
  if (!Number.isInteger(count) || count < 1) return reject('count');
  if (liveGuards(world) + count > GLOBAL.maxDefenderGuards) return reject('guard_limit');
  let at = world.map.def.defenderSpawn;
  if (spawn !== 'core') {
    const g = reinforcementGate(world, spawn);
    if (!g) return reject('spawn');
    at = gateSpawnPoint(world, g);
  }
  const t = type as DefGuardType;
  if (!spend(world, 'DEF', UNIT_STATS[t].cost * count)) return reject('gold');
  const units = spawnGroup(world, t, 'DEF', at.x, at.z, count, REINFORCEMENTS.spawnSpread);
  return { ok: true, ids: units.map((u) => u.id) };
}

/** `callReinforcements{gateId}`: 3 free footmen, 45 s cooldown (TECH_PLAN §6.4). */
export function callReinforcements(world: World, gateId: EntityId): CommandResult {
  if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return reject('phase');
  const g = reinforcementGate(world, gateId);
  if (!g) return reject('not_found');
  if (world.tick < g.readyTick) return reject('cooldown');
  const room = GLOBAL.maxDefenderGuards - liveGuards(world);
  const n = Math.min(REINFORCEMENTS.count, room);
  if (n <= 0) return reject('guard_limit');
  const p = gateSpawnPoint(world, g);
  const units = spawnGroup(
    world,
    REINFORCEMENTS.unit,
    'DEF',
    p.x,
    p.z,
    n,
    REINFORCEMENTS.spawnSpread,
  );
  g.readyTick = world.tick + secondsToTicks(REINFORCEMENTS.cooldown);
  world.events.push({ t: 'reinforcements', gateId, count: n });
  return { ok: true, ids: units.map((u) => u.id) };
}
