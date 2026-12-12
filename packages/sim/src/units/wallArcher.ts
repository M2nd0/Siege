import {
  UNIT_STATS,
  WALL_ARCHER_WALLS,
  reject,
  type CommandResult,
  type EntityId,
  type Layer,
} from '@siege/shared';
import { spend } from '../economy/economy';
import type { World } from '../world/world';
import { hasWallArcher } from '../structures/structures';
import { openSpotNear } from './guards';
import { spawnUnit } from './spawn';

/**
 * `buyWallArcher{wallId}` (2026-12-11): the defender pays 300 g for one archer on a wall segment.
 * It stands on the wall-walk when the segment has one (map walls), otherwise on the ground beside
 * it. It is immortal and holds its ground; it dies only when the wall falls or is sold.
 */
export function buyWallArcher(world: World, wallId: EntityId): CommandResult {
  const wall = world.entities.get(wallId);
  if (!wall || wall.kind !== 'Structure') return reject('not_found');
  const s = wall;
  if (s.side !== 'DEF' || !s.alive || s.rubble) return reject('not_found');
  if (!(WALL_ARCHER_WALLS as readonly string[]).includes(s.type)) return reject('type');
  if (hasWallArcher(world, s)) return reject('has_archer');
  const nav = world.nav;
  let layer: Layer = 0;
  let x = s.pos.x;
  let z = s.pos.z;
  if (s.wallWalk) {
    const top = s.cells.find((c) => nav.walkable[nav.n + c] === 1);
    if (top !== undefined) {
      layer = 1;
      x = nav.centerX(top);
      z = nav.centerZ(top);
    }
  }
  if (layer === 0) {
    const p = openSpotNear(world, x, z, 'DEF');
    x = p.x;
    z = p.z;
  }
  if (!spend(world, 'DEF', UNIT_STATS.wallArcher.cost)) return reject('gold');
  const u = spawnUnit(world, 'wallArcher', 'DEF', x, z, layer);
  u.anchorId = s.id;
  u.stance = { fire: 'fireAtWill', move: 'holdPosition' };
  return { ok: true, id: u.id };
}
