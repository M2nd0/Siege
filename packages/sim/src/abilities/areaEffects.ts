import type { Layer, Side } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { explosionKnockback } from '../combat/projectiles';
import { isStructureTargetable, distToRect } from '../structures/structures';
import type { AreaEffectEntity, AreaEffectType, HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { TICK_DT } from '../time';

export interface AreaEffectTiming {
  startTick: number;
  endTick: number;
  unitDps: number;
  structureDps: number;
  onlyLayer: Layer | null;
}

/** Spawns a damage area (fire rain, burning oil) owned by `side` (TECH_PLAN §5.1). */
export function spawnAreaEffect(
  world: World,
  type: AreaEffectType,
  side: Side,
  ownerId: AreaEffectEntity['ownerId'],
  x: number,
  z: number,
  radius: number,
  t: AreaEffectTiming & { burst?: AreaEffectEntity['burst'] },
): AreaEffectEntity {
  const e: AreaEffectEntity = {
    id: world.ids.next(),
    kind: 'AreaEffect',
    type,
    side,
    pos: { x, y: 0, z },
    rot: 0,
    hp: 1,
    maxHp: 1,
    layer: 0,
    flags: 0,
    alive: true,
    ownerId,
    radius,
    ...t,
  };
  world.entities.set(e.id, e);
  return e;
}

/** One-shot blast of an area at its start tick (meteor, planted charge). */
function burst(world: World, a: AreaEffectEntity): void {
  const b = a.burst!;
  const src = { id: a.ownerId, side: a.side, x: a.pos.x, z: a.pos.z };
  a.alive = false;
  if (a.type === 'charge')
    world.events.push({ t: 'charge_exploded', id: a.id, x: a.pos.x, z: a.pos.z });
  if (b.coreOnly) {
    const core = world.entities.get(world.coreId);
    if (core && core.kind === 'Structure' && core.side !== a.side && isStructureTargetable(core)) {
      applyDamage(world, core, b.structureDamage, src, 'ability');
    }
    return;
  }
  if (b.unitDamage > 0) {
    const hitList: (UnitEntity | HeroEntity)[] = [];
    world.grid.query(a.pos.x, a.pos.z, a.radius + 3, (_i, u) => {
      if (!u.alive || u.side === a.side || u.move.link) return;
      if (Math.hypot(u.pos.x - a.pos.x, u.pos.z - a.pos.z) > a.radius + u.radius) return;
      hitList.push(u);
    });
    for (const h of world.heroList) {
      if (!h.alive || h.side === a.side) continue;
      if (Math.hypot(h.pos.x - a.pos.x, h.pos.z - a.pos.z) > a.radius + h.radius) continue;
      hitList.push(h);
    }
    for (const v of hitList) applyDamage(world, v, b.unitDamage, src, 'ability');
    if (b.knockback) explosionKnockback(world, hitList, a.pos.x, a.pos.z, b.knockback);
  }
  if (b.structureDamage > 0) {
    for (const s of world.entities.values()) {
      if (s.kind !== 'Structure' || s.side === a.side || !isStructureTargetable(s)) continue;
      if (distToRect(a.pos.x, a.pos.z, s.rect) > a.radius) continue;
      applyDamage(world, s, b.structureDamage, src, 'ability');
    }
  }
}

/**
 * Applies area damage per tick to enemy units, heroes and structures inside; expires areas.
 * Areas with a `burst` deal their damage once at the start tick instead.
 */
export function updateAreaEffects(world: World): void {
  const now = world.tick;
  for (const a of world.entities.values()) {
    if (a.kind !== 'AreaEffect' || !a.alive) continue;
    if (now >= a.endTick && !a.burst) {
      a.alive = false;
      continue;
    }
    if (now < a.startTick) continue;
    if (a.burst) {
      burst(world, a);
      continue;
    }
    const src = { id: a.ownerId, side: a.side, x: a.pos.x, z: a.pos.z };
    const cause = a.type === 'oil' ? 'trap' : 'ability';
    if (a.unitDps > 0) {
      world.grid.query(a.pos.x, a.pos.z, a.radius + 3, (_i, u) => {
        if (!u.alive || u.side === a.side || u.move.link) return;
        if (a.onlyLayer !== null && u.layer !== a.onlyLayer) return;
        if (Math.hypot(u.pos.x - a.pos.x, u.pos.z - a.pos.z) > a.radius + u.radius) return;
        applyDamage(world, u, a.unitDps * TICK_DT, src, cause);
      });
      for (const h of world.heroList) {
        if (!h.alive || h.side === a.side || h.body.climb) continue;
        if (a.onlyLayer !== null && h.layer !== a.onlyLayer) continue;
        if (Math.hypot(h.pos.x - a.pos.x, h.pos.z - a.pos.z) > a.radius + h.radius) continue;
        applyDamage(world, h, a.unitDps * TICK_DT, src, cause);
      }
    }
    if (a.structureDps > 0) {
      for (const s of world.entities.values()) {
        if (s.kind !== 'Structure' || s.side === a.side || !isStructureTargetable(s)) continue;
        if (distToRect(a.pos.x, a.pos.z, s.rect) > a.radius) continue;
        applyDamage(world, s, a.structureDps * TICK_DT, src, cause);
      }
    }
  }
}
