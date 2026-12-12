import { CellFlag, UNIT_RULES, UNIT_STATS } from '@siege/shared';
import { applyImpulse, knockback } from '../combat/knockback';
import { applyStatus } from '../combat/status';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';

/**
 * On-hit rules of special melee units (TECH_PLAN §5.6, §6.3): the troll knocks back every
 * unit its AoE hit by 3 m; the ram knocks back enemy infantry within 2 m in front of it.
 */
export function onMeleeHit(
  world: World,
  u: UnitEntity,
  victims: readonly (UnitEntity | HeroEntity)[],
): void {
  if (u.type === 'troll') {
    for (const v of victims) {
      if (!v.alive) continue;
      knockback(world, v, v.pos.x - u.pos.x, v.pos.z - u.pos.z, UNIT_RULES.troll.knockMeters);
    }
  } else if (u.type === 'ram') {
    const fx = Math.sin(u.rot);
    const fz = Math.cos(u.rot);
    const r = u.radius + UNIT_RULES.ram.knockRadius;
    world.grid.query(u.pos.x, u.pos.z, r, (_i, o) => {
      if (!o.alive || o.side === u.side || o.layer !== u.layer) return;
      if (UNIT_STATS[o.type].size !== 'infantry') return;
      const dx = o.pos.x - u.pos.x;
      const dz = o.pos.z - u.pos.z;
      if (Math.hypot(dx, dz) > r + o.radius || dx * fx + dz * fz <= 0) return;
      applyImpulse(world, o, dx, dz, UNIT_RULES.ram.knockMeters);
    });
    // Heroes in front are infantry-sized: knocked back too.
    for (const h of world.heroList) {
      if (!h.alive || h.side === u.side || h.layer !== u.layer || h.body.climb) continue;
      const dx = h.pos.x - u.pos.x;
      const dz = h.pos.z - u.pos.z;
      if (Math.hypot(dx, dz) > r + h.radius || dx * fx + dz * fz <= 0) continue;
      knockback(world, h, dx, dz, UNIT_RULES.ram.knockMeters);
    }
  }
}

/**
 * Per-tick unit specials: sniper forest stealth (invisible to DEF while in a forest cell and
 * it has not fired for 3 s) and priest healing (12 HP/s on the lowest-HP damaged ally in
 * range).
 */
export function updateUnitSpecials(world: World): void {
  const now = world.tick;
  const N = world.map.size;
  const stealthTicks = secondsToTicks(UNIT_RULES.sniper.stealthAfterNoFire);
  for (const u of world.units) {
    if (!u.alive) continue;
    if (u.type === 'sniper') {
      const cx = Math.floor(u.pos.x);
      const cz = Math.floor(u.pos.z);
      const forest =
        u.layer === 0 &&
        cx >= 0 &&
        cz >= 0 &&
        cx < N &&
        cz < N &&
        (world.map.cellFlags[cz * N + cx]! & CellFlag.FOREST) !== 0;
      if (forest && now - u.combat.lastAttackTick >= stealthTicks) {
        applyStatus(u.statuses, 'invisible', now, 1, 1, 0, u.id);
      }
    } else if (u.type === 'priest') {
      const st = UNIT_STATS.priest;
      let best: UnitEntity | null = null;
      world.grid.query(u.pos.x, u.pos.z, st.range + 2, (_i, o) => {
        if (!o.alive || o.side !== u.side || o.hp >= o.maxHp || o === u) return;
        if (Math.hypot(o.pos.x - u.pos.x, o.pos.z - u.pos.z) > st.range + o.radius) return;
        if (!best || o.hp < best.hp) best = o;
      });
      const target = best as UnitEntity | null;
      if (target) target.hp = Math.min(target.maxHp, target.hp + st.damage * TICK_DT);
    }
  }
}
