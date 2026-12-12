import { COMBAT, STRUCTURE_STATS, yawOf } from '@siege/shared';
import { attackerMultiplier, type HitSource } from '../combat/damage';
import { spawnProjectileFrom } from '../combat/projectiles';
import { hasStatus } from '../combat/status';
import { isHeroTargetable, priorityRank } from '../combat/targeting';
import type { Entity, HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { distToRect } from './structures';

/** Tower range including the +4 m wall-walk bonus (TECH_PLAN §5.5). */
export function towerRange(s: StructureEntity): number {
  const st = STRUCTURE_STATS[s.type];
  return st.range + (s.layer === 1 ? st.wallWalkRangeBonus : 0);
}

type TowerTarget = UnitEntity | HeroEntity;

function towerReach(s: StructureEntity, u: TowerTarget): number {
  return distToRect(u.pos.x, u.pos.z, s.rect) - u.radius;
}

function validTowerTarget(world: World, s: StructureEntity, u: Entity | undefined): boolean {
  if (!u || u.side === s.side) return false;
  if (u.kind === 'Unit') {
    if (!u.alive || u.move.link || u.underground) return false;
    if (hasStatus(u.statuses, 'invisible', world.tick)) return false;
  } else if (u.kind === 'Hero') {
    if (!isHeroTargetable(world, u)) return false;
  } else {
    return false;
  }
  if (!world.vis.isVisible(s.side, u.pos.x, u.pos.z)) return false;
  return towerReach(s, u) <= towerRange(s);
}

function pickTowerTarget(world: World, s: StructureEntity): TowerTarget | null {
  const range = towerRange(s);
  const pri = STRUCTURE_STATS[s.type].priority;
  let best: TowerTarget | null = null;
  let bestRank = Infinity;
  let bestD = Infinity;
  world.grid.query(s.pos.x, s.pos.z, range + 4, (_i, u) => {
    if (!validTowerTarget(world, s, u)) return;
    const d = towerReach(s, u);
    const rank = priorityRank(pri, u);
    if (rank < bestRank || (rank === bestRank && d < bestD)) {
      bestRank = rank;
      bestD = d;
      best = u;
    }
  });
  for (const h of world.heroList) {
    if (!validTowerTarget(world, s, h)) continue;
    const d = towerReach(s, h);
    const rank = priorityRank(pri, h);
    if (rank < bestRank || (rank === bestRank && d < bestD)) {
      bestRank = rank;
      bestD = d;
      best = h;
    }
  }
  return best;
}

/**
 * Towers auto-target per their priority list (TECH_PLAN §5.5, §6.4) and fire projectiles from
 * their top. A stunned tower (Freeze Wall) does not fire.
 */
export function updateTowers(world: World): void {
  const now = world.tick;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.turret || !s.alive || s.rubble) continue;
    if (hasStatus(s.statuses, 'stun', now)) continue;
    const tr = s.turret;
    let t = tr.targetId ? world.entities.get(tr.targetId) : undefined;
    if (!validTowerTarget(world, s, t) || (now + s.id) % COMBAT.retargetTicks === 0) {
      const picked = pickTowerTarget(world, s);
      tr.targetId = picked ? picked.id : 0;
      t = picked ?? undefined;
    }
    if (!t || (t.kind !== 'Unit' && t.kind !== 'Hero') || now < tr.nextAttackTick) continue;
    const st = STRUCTURE_STATS[s.type];
    tr.nextAttackTick = now + Math.max(1, secondsToTicks(st.interval));
    s.rot = yawOf({ x: t.pos.x - s.pos.x, z: t.pos.z - s.pos.z });
    const src: HitSource = {
      id: s.id,
      side: s.side,
      damage: st.damage * attackerMultiplier(world, s),
      vsStructures: 1,
      vsUnits: 1,
      x: s.pos.x,
      z: s.pos.z,
      attackerType: s.type,
      ranged: true,
      effects: st.hitEffects,
    };
    world.events.push({ t: 'attack', id: s.id, targetId: t.id });
    spawnProjectileFrom(
      world,
      s,
      { x: s.pos.x, y: s.pos.y + s.height, z: s.pos.z },
      st.projectile ?? 'arrow',
      0,
      t,
      src,
    );
  }
}
